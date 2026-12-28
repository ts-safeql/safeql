import dedent from "dedent";
import fs from "fs";
import path from "path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { type TestDatabaseHandle, TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import plugin from "../src/index";

const toMigration = (name: string, ...statements: string[]) => dedent`
  import type { MigrationInterface, QueryRunner } from "typeorm";

  export class ${name} implements MigrationInterface {
    async up(queryRunner: QueryRunner) {
      for (const statement of ${JSON.stringify(statements)}) await queryRunner.query(statement);
    }
    async down() {}
  }
`;

const CREATE_MEMBER = toMigration("CreateMember1700000000000", "CREATE TABLE member (id INT)");

describe("the migrate hook", () => {
  let folder!: string;
  let database!: TestDatabaseHandle;

  beforeAll(async () => {
    database = await new TestDatabaseProvisioner().create();
    folder = fs.mkdtempSync(path.join(__dirname, ".migrations-"));
  });

  afterEach(async () => {
    for (const file of fs.readdirSync(folder))
      fs.rmSync(path.join(folder, file), { recursive: true });
    await emptyDatabase();
  });

  afterAll(async () => {
    fs.rmdirSync(folder);
    await database.remove();
  });

  it("should run migrations by their timestamps, also one that can't run in a transaction", async () => {
    // ARRANGE
    const statement = "CREATE INDEX CONCURRENTLY member_id ON member (id)";
    writeFile("a.ts", toMigration("AddIndex1700000000001", statement));
    writeFile("b.ts", CREATE_MEMBER);
    writeFile("helpers.ts", "export function quote() {}");

    // ACT
    await runMigrations();

    // ASSERT
    expect(await listColumns("member_id")).toEqual(["id"]);
  });

  it("should run the JavaScript migrations TypeORM generates, also in a subfolder", async () => {
    // ARRANGE
    const migration = dedent`
      module.exports = class CreateMember1700000000000 {
        async up(queryRunner) { await queryRunner.query("CREATE TABLE member (id INT)"); }
        async down() {}
      }
    `;

    fs.mkdirSync(path.join(folder, "2024"));
    writeFile("2024/create-member.cjs", migration);

    // ACT
    await runMigrations();

    // ASSERT
    expect(await listColumns("member")).toEqual(["id"]);
  });

  it("should leave a folder without migration classes to SafeQL's own runner", async () => {
    // ARRANGE
    writeFile("1.sql", "CREATE TABLE member (id INT)");

    // ACT
    const result = await runMigrations();

    // ASSERT
    expect(result).toBe(false);
  });

  it("should run only the migrations that the folder's index file exports", async () => {
    // ARRANGE
    writeFile("create-member.ts", CREATE_MEMBER);
    writeFile("unused.ts", CREATE_MEMBER);
    writeFile(
      "index.ts",
      'import * as all from "./create-member"; export default Object.values(all);',
    );

    // ACT
    await runMigrations();

    // ASSERT
    expect(await listColumns("member")).toEqual(["id"]);
  });

  it("should run a migration and the files it imports as they are after an edit", async () => {
    // ARRANGE
    const migration = dedent`
      import type { QueryRunner } from "typeorm";
      import table from "./table.json";

      export class CreateMember1700000000000 {
        async up(queryRunner: QueryRunner) {
          const { owner } = require("./owner");
          const columns = ["id INT", table.column, owner];
          await queryRunner.query("CREATE TABLE member (" + columns.join() + ")");
        }
        async down() {}
      }
    `;

    writeFile("index.ts", 'export * from "./create-member";');
    writeFile("create-member.ts", migration);
    writeFile("table.json", '{ "column": "name TEXT" }');
    writeFile("owner.ts", 'export const owner = "team INT";');
    await runMigrations();
    await emptyDatabase();
    writeFile("create-member.ts", migration.replace("id INT", "code INT"));
    writeFile("table.json", '{ "column": "nickname TEXT" }');
    writeFile("owner.ts", 'export const owner = "group_id INT";');

    // ACT
    await runMigrations();

    // ASSERT
    expect(await listColumns("member")).toEqual(["code", "nickname", "group_id"]);
  });

  it("should run a migration that imports an entity through paths added to its tsconfig.json", async () => {
    // ARRANGE
    const entity = dedent`
      import "reflect-metadata";
      import { Column, Entity } from "typeorm";

      @Entity()
      export class Member {
        @Column({ primary: true })
        id!: number;
      }
    `;

    writeFile("tsconfig.json", "{}");
    writeFile("create-member.ts", CREATE_MEMBER);
    await runMigrations();
    await emptyDatabase();

    writeFile(
      "tsconfig.json",
      '{ "compilerOptions": { "baseUrl": "${configDir}", "paths": { "@/*": ["${configDir}/*"] } } }',
    );
    writeFile("member.ts", entity);
    writeFile("create-member.ts", `import "@/member"; import "member";\n${CREATE_MEMBER}`);

    // ACT
    await runMigrations();

    // ASSERT
    expect(await listColumns("member")).toEqual(["id"]);
  });

  it("should add the extensions and the table that generated migrations rely on", async () => {
    // ARRANGE
    const migration = dedent`
      import { Table } from "typeorm";

      export class CreateTeam1700000000000 {
        id = { name: "id", type: "uuid", isGenerated: true, generationStrategy: "uuid" } as const;

        async up(queryRunner) {
          await queryRunner.createTable(new Table({ name: "team", columns: [this.id] }));
          await queryRunner.query("ALTER TABLE team ADD name CITEXT, ADD tags hstore");
          await queryRunner.query("INSERT INTO typeorm_metadata(type, name) VALUES ('VIEW', 'x')");
        }
      }
    `;

    writeFile("create-team.ts", migration);

    // ACT
    await runMigrations();

    // ASSERT
    expect(await listColumns("team")).toEqual(["id", "name", "tags"]);
  });

  it("should add an extension without repeating what a migration without a transaction saved", async () => {
    // ARRANGE
    const migration = toMigration(
      "CreateTeam1700000000000",
      'CREATE EXTENSION "uuid-ossp"',
      "CREATE TABLE team (id uuid DEFAULT uuid_generate_v4())",
      "ALTER TABLE team ADD tags hstore",
      "CREATE INDEX CONCURRENTLY team_tags ON team (tags)",
    );

    writeFile("a.ts", migration.replace("async up", "transaction = false as const;\nasync up"));

    // ACT
    await runMigrations();

    // ASSERT
    expect(await listColumns("team_tags")).toEqual(["tags"]);
  });

  it("should run a migration that uses the enum value it adds", async () => {
    // ARRANGE
    writeFile("a.ts", toMigration("AddRole1700000000000", "CREATE TYPE role AS ENUM ('member')"));

    writeFile(
      "b.ts",
      toMigration(
        "AddOwner1700000000001",
        "ALTER TYPE role ADD VALUE 'owner'",
        "CREATE TABLE member (role role DEFAULT 'owner')",
      ),
    );

    // ACT
    await runMigrations();

    // ASSERT
    expect(await listColumns("member")).toEqual(["role"]);
  });

  it("should name the migration that fails", async () => {
    // ARRANGE
    const statement = "ALTER TABLE nope ADD COLUMN x INT";
    writeFile("create-member.ts", CREATE_MEMBER);
    writeFile("broken.ts", toMigration("Broken1700000000001", statement));

    // ACT
    const migration = runMigrations();

    // ASSERT
    await expect(migration).rejects.toThrow(
      'TypeORM migration failed (in "Broken1700000000001"): relation "nope" does not exist',
    );
  });

  async function emptyDatabase() {
    await database.sql.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  }

  function writeFile(name: string, source: string) {
    fs.writeFileSync(path.join(folder, name), source);
  }

  async function runMigrations() {
    const { url: databaseUrl, sql } = database;
    const context = { databaseUrl, sql, migrationsDir: folder, projectDir: __dirname };
    return await plugin.factory({}).migrate?.(context);
  }

  async function listColumns(relation: string) {
    const rows = await database.sql<{ name: string }[]>`
      SELECT attname AS name FROM pg_attribute
      WHERE attrelid = to_regclass(${relation}) AND attnum > 0
    `;

    return rows.map(({ name }) => name);
  }
});
