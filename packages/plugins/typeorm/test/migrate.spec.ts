import dedent from "dedent";
import fs from "fs";
import path from "path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { type TestDatabaseHandle, TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import plugin from "../src/index";

const toMigration = (name: string, statement: string, members = "") => dedent`
  import type { MigrationInterface, QueryRunner } from "typeorm";

  export class ${name} implements MigrationInterface {
    ${members}
    async up(queryRunner: QueryRunner) {
      await queryRunner.query(\`${statement}\`);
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
    for (const file of fs.readdirSync(folder)) fs.rmSync(path.join(folder, file));
    await database.sql.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  });

  afterAll(async () => {
    fs.rmdirSync(folder);
    await database.remove();
  });

  it("should run migrations by their timestamps, also one without a transaction", async () => {
    // ARRANGE
    const index = "CREATE INDEX CONCURRENTLY member_id ON member (id)";
    writeFile("a.ts", toMigration("AddIndex1700000000001", index, "transaction = false as const;"));
    writeFile("b.ts", CREATE_MEMBER);
    writeFile("helpers.ts", "export function quote() {}");

    // ACT
    await runMigrations();

    // ASSERT
    expect(await listColumns("member_id")).toEqual(["id"]);
  });

  it("should run only the migrations that the folder's index file exports", async () => {
    // ARRANGE
    writeFile("create-member.ts", CREATE_MEMBER);
    writeFile("unused.ts", CREATE_MEMBER);
    writeFile("index.ts", 'export * from "./create-member";');

    // ACT
    await runMigrations();

    // ASSERT
    expect(await listColumns("member")).toEqual(["id"]);
  });

  it("should run a migration as it is after an edit", async () => {
    // ARRANGE
    writeFile("create-member.ts", CREATE_MEMBER);
    await runMigrations();
    await database.sql`DROP TABLE member, migrations`;
    writeFile("create-member.ts", CREATE_MEMBER.replace("id INT", "code TEXT"));

    // ACT
    await runMigrations();

    // ASSERT
    expect(await listColumns("member")).toEqual(["code"]);
  });

  it("should run what TypeORM generates for uuid, citext and view entities", async () => {
    // ARRANGE
    const statements = dedent`
      CREATE TABLE "team" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" citext NOT NULL);
      CREATE VIEW "team_name" AS SELECT name FROM team;
      INSERT INTO "typeorm_metadata"("database", "schema", "table", "type", "name", "value")
      VALUES (DEFAULT, 'public', DEFAULT, 'VIEW', 'team_name', 'SELECT name FROM team')
    `;

    writeFile("create-team.ts", toMigration("CreateTeam1700000000000", statements));

    // ACT
    await runMigrations();

    // ASSERT
    expect(await listColumns("team_name")).toEqual(["name"]);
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

  function writeFile(name: string, source: string) {
    fs.writeFileSync(path.join(folder, name), source);
  }

  async function runMigrations() {
    const { url: databaseUrl, sql } = database;
    const context = { databaseUrl, sql, migrationsDir: folder, projectDir: __dirname };
    await plugin.factory({}).migrate?.(context);
  }

  async function listColumns(relation: string) {
    const rows = await database.sql<{ name: string }[]>`
      SELECT attname AS name FROM pg_attribute
      WHERE attrelid = to_regclass(${relation}) AND attnum > 0
    `;

    return rows.map(({ name }) => name);
  }
});
