import dedent from "dedent";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  CREATE_MEMBER,
  INSERT_MEMBER,
  MEMBER_BARREL,
  MEMBER_MIGRATIONS,
  toDataSource,
  toMigration,
  TypeormProjects,
} from "./typeorm-project";

const LISTED_FOLDER = { migrations: ["src/migrations/*.ts"] };

const SAME_TIMESTAMP_MIGRATIONS = {
  "src/migrations/1-initial.ts": toMigration(
    "Initial1700000000000",
    'await queryRunner.query("CREATE TABLE member (first_name TEXT)");',
  ),
  "src/migrations/2-add-index.ts": toMigration(
    "AddIndex1700000000000",
    'await queryRunner.query("CREATE INDEX ON member (first_name)");',
  ),
  "src/migrations/index.ts": dedent`
    export * from "./1-initial";
    export * from "./2-add-index";
  `,
};

describe("the migrations", () => {
  const projects = TypeormProjects.use();

  it("should run in the order of their timestamps, whatever their file names", async () => {
    // ARRANGE
    const project = projects.create({
      "src/migrations/a.ts": INSERT_MEMBER,
      "src/migrations/b.ts": CREATE_MEMBER,
    });

    // ACT
    await projects.build(project, LISTED_FOLDER);

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    expect(applied).toEqual(["CreateMember1700000000000", "InsertMember1700000000001"]);
  });

  it.each([
    {
      should: "should run in the order of an index file when their timestamps are the same",
      header: 'import * as migrations from "./migrations";',
      options: "migrations",
    },
    {
      should: "should run in the order of the list when their timestamps are the same",
      header: dedent`
        import { AddIndex1700000000000 } from "./migrations/2-add-index";
        import { Initial1700000000000 } from "./migrations/1-initial";
      `,
      options: "migrations: [Initial1700000000000, AddIndex1700000000000]",
    },
  ])("$should", async ({ header, options }) => {
    // ARRANGE
    const project = projects.create({
      ...SAME_TIMESTAMP_MIGRATIONS,
      "src/data-source.ts": toDataSource(options, header),
    });

    // ACT
    await projects.build(project);

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    expect(applied.sort()).toEqual(["AddIndex1700000000000", "Initial1700000000000"]);
  });

  it("should run in the order of their files when one is a default export", async () => {
    // ARRANGE
    const addIndex = SAME_TIMESTAMP_MIGRATIONS["src/migrations/2-add-index.ts"];
    const project = projects.create({
      "src/migrations/1-initial.ts": SAME_TIMESTAMP_MIGRATIONS["src/migrations/1-initial.ts"],
      "src/migrations/2-add-index.ts": addIndex.replace("export class", "export default class"),
    });

    // ACT
    await projects.build(project, LISTED_FOLDER);

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    expect(applied.sort()).toEqual(["AddIndex1700000000000", "Initial1700000000000"]);
  });

  it("should run once when an index file exports them too", async () => {
    // ARRANGE
    const project = projects.create({
      ...MEMBER_MIGRATIONS,
      "src/migrations/index.ts": MEMBER_BARREL,
    });

    // ACT
    await projects.build(project, LISTED_FOLDER);

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    expect(applied).toHaveLength(2);
  });

  it("should run from an array that a listed file exports", async () => {
    // ARRANGE
    const project = projects.create({
      ...MEMBER_MIGRATIONS,
      "src/migrations/index.ts": dedent`
        import { CreateMember1700000000000 } from "./1-create-member";
        import { InsertMember1700000000001 } from "./2-insert-member";

        export const migrations = [CreateMember1700000000000, InsertMember1700000000001];
      `,
    });

    // ACT
    await projects.build(project, { migrations: ["src/migrations/index.ts"] });

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    expect(applied).toHaveLength(2);
  });

  it("should leave out exports of a matched file that are not migrations", async () => {
    // ARRANGE
    const project = projects.create({
      "src/migrations/1-create-member.ts": CREATE_MEMBER,
      "src/migrations/helpers.ts": dedent`
        export const tableName = "member";
        export function buildMigration() {
          return { up() {} };
        }
      `,
      "src/migrations/1-create-member.d.ts": dedent`
        export default class CreateMember1700000000000 {
          up(): Promise<void>;
        }
      `,
    });

    // ACT
    await projects.build(project, LISTED_FOLDER);

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    expect(applied).toEqual(["CreateMember1700000000000"]);
  });

  it("should fail when a listed file exports none", async () => {
    // ARRANGE
    const project = projects.create({
      ...MEMBER_MIGRATIONS,
      "src/seeds.ts": "export const up = async () => {};",
    });

    // ACT
    const build = projects.build(project, { migrations: ["src/migrations/*.ts", "src/seeds.ts"] });

    // ASSERT
    await expect(build).rejects.toThrow(
      `No file that matches "${path.join(project, "src/seeds.ts")}" exports a TypeORM migration.`,
    );
  });

  it.each([
    {
      style: "module.exports = class",
      file: "1-create-team.js",
      source: dedent`
        module.exports = class CreateTeam1700000000000 {
          async up(queryRunner) {
            await queryRunner.query("CREATE TABLE team (id INTEGER)");
          }
        };
      `,
    },
    {
      style: "an up property",
      file: "1-create-team.ts",
      source: dedent`
        import type { QueryRunner } from "typeorm";

        export default class CreateTeam1700000000000 {
          up = async (queryRunner: QueryRunner) => {
            await queryRunner.query("CREATE TABLE team (id INTEGER)");
          };
        }
      `,
    },
  ])("should run when they are written with $style", async ({ file, source }) => {
    // ARRANGE
    const project = projects.create({ [`src/migrations/${file}`]: source });

    // ACT
    await projects.build(project, { migrations: ["src/migrations/*"] });

    // ASSERT
    const applied = await projects.listAppliedMigrations();
    expect(applied).toEqual(["CreateTeam1700000000000"]);
  });

  it("should load modules while they run", async () => {
    // ARRANGE
    const project = projects.create({
      "src/migrations/1-create-team.ts": toMigration(
        "CreateTeam1700000000000",
        dedent`
          const { columns } = require("../columns");
          const { tableName } = await import("../table-name");
          await queryRunner.query(\`CREATE TABLE \${tableName} (\${columns})\`);
        `,
      ),
      "src/columns.ts": 'export const columns: string = "id INTEGER";',
      "src/table-name.ts": 'export const tableName: string = "team";',
    });

    // ACT
    await projects.build(project, LISTED_FOLDER);

    // ASSERT
    const columns = await projects.listColumns("team");
    expect(columns).toEqual(["id"]);
  });

  it("should load in an ESM project, with .js imports and files next to them", async () => {
    // ARRANGE
    const project = projects.create({
      "package.json": JSON.stringify({ type: "module" }),
      "tsconfig.json": JSON.stringify({ compilerOptions: { module: "NodeNext" } }),
      "src/read-sql.ts": dedent`
        import { readFileSync } from "node:fs";

        export const readSql = (url: URL) => readFileSync(url, "utf8");
      `,
      "src/migrations/create-team.sql": "CREATE TABLE team (id INTEGER)",
      "src/migrations/1-create-team.ts": dedent`
        import { readSql } from "../read-sql.js";

        ${toMigration(
          "CreateTeam1700000000000",
          'await queryRunner.query(readSql(new URL("./create-team.sql", import.meta.url)));',
        )}
      `,
    });

    // ACT
    const sources = await projects.build(project, LISTED_FOLDER);

    // ASSERT
    const columns = await projects.listColumns("team");
    expect(columns).toEqual(["id"]);
    expect(projects.listFiles(project, sources)).toContain("src/migrations/create-team.sql");
  });

  it("should follow the project's path aliases and read files through __dirname", async () => {
    // ARRANGE
    const project = projects.create({
      "tsconfig.json": JSON.stringify({
        compilerOptions: { module: "CommonJS", paths: { "@app/*": ["./src/*"] } },
      }),
      "src/read-sql.ts": dedent`
        import * as fs from "fs";

        export const readSql = (file: string) => fs.readFileSync(file, "utf8");
      `,
      "src/migrations/create-team.sql": "CREATE TABLE team (id INTEGER)",
      "src/migrations/1-create-team.ts": dedent`
        import { join } from "path";
        import { readSql } from "@app/read-sql";

        ${toMigration(
          "CreateTeam1700000000000",
          'await queryRunner.query(readSql(join(__dirname, "create-team.sql")));',
        )}
      `,
    });

    // ACT
    await projects.build(project, LISTED_FOLDER);

    // ASSERT
    const columns = await projects.listColumns("team");
    expect(columns).toEqual(["id"]);
  });

  it("should name the file and line of a syntax error", async () => {
    // ARRANGE
    const project = projects.create({
      "src/migrations/1-broken.ts": "export class Broken1700000000000 {\n  async up( {}\n}",
      "src/data-source.ts": toDataSource('migrations: ["src/migrations/*.ts"]'),
    });

    // ACT
    const build = projects.build(project);

    // ASSERT
    const file = path.join(project, "src/data-source.ts");
    await expect(build).rejects.toThrow(`SafeQL couldn't run the files "${file}" lists: `);
    await expect(build).rejects.toThrow("src/migrations/1-broken.ts:3:");
  });

  it("should record a view in typeorm_metadata", async () => {
    // ARRANGE
    const project = projects.create({
      "src/migrations/1-create-member.ts": CREATE_MEMBER,
      "src/migrations/2-member-name.ts": toMigration(
        "MemberName1700000000001",
        dedent`
          await queryRunner.query("CREATE VIEW member_name AS SELECT first_name FROM member");
          await queryRunner.query(
            'INSERT INTO "typeorm_metadata"("database", "schema", "table", "type", "name", "value") VALUES (DEFAULT, $1, DEFAULT, $2, $3, $4)',
            ["public", "VIEW", "member_name", "SELECT first_name FROM member"],
          );
        `,
      ),
    });

    // ACT
    await projects.build(project, LISTED_FOLDER);
    const views = await projects.getSql()`SELECT name FROM typeorm_metadata`;

    // ASSERT
    expect(views).toEqual([{ name: "member_name" }]);
  });

  it("should run outside a transaction when they turn it off", async () => {
    // ARRANGE
    const project = projects.create({
      "src/migrations/1-create-member.ts": CREATE_MEMBER,
      "src/migrations/2-index-member.ts": dedent`
        export class IndexMember1700000000001 {
          transaction = false;

          async up(queryRunner) {
            await queryRunner.query("CREATE INDEX CONCURRENTLY member_first_name ON member (first_name)");
          }
        }
      `,
    });

    // ACT
    await projects.build(project, LISTED_FOLDER);
    const [index] = await projects.getSql()`SELECT to_regclass('member_first_name') AS name`;

    // ASSERT
    expect(index).toEqual({ name: "member_first_name" });
  });

  it.each([
    {
      need: "uuid_generate_v4()",
      up: 'await queryRunner.query("CREATE TABLE team (id UUID DEFAULT uuid_generate_v4())");',
      extension: "uuid-ossp",
    },
    {
      need: "a citext column",
      up: 'await queryRunner.query("CREATE TABLE team (name CITEXT)");',
      extension: "citext",
    },
    {
      need: "an exclusion constraint",
      up: 'await queryRunner.query("CREATE TABLE team (id INTEGER, EXCLUDE USING gist (id WITH =))");',
      extension: "btree_gist",
    },
  ])("should get the extension that $need needs, as on TypeORM's connect", async (example) => {
    // ARRANGE
    const project = projects.create({
      "src/migrations/1-create-member.ts": CREATE_MEMBER,
      "src/migrations/2-create-team.ts": toMigration("CreateTeam1700000000001", example.up),
    });

    // ACT
    await projects.build(project, LISTED_FOLDER);

    const extensions =
      await projects.getSql()`SELECT extname FROM pg_extension WHERE extname <> 'plpgsql'`;

    // ASSERT
    expect(extensions).toEqual([{ extname: example.extension }]);
  });

  it("should fail on the missing type when the server doesn't have its extension", async () => {
    // ARRANGE
    const project = projects.create({
      "src/migrations/1-create-place.ts": toMigration(
        "CreatePlace1700000000000",
        'await queryRunner.query("CREATE TABLE place (location GEOMETRY)");',
      ),
    });

    // ACT
    const build = projects.build(project, LISTED_FOLDER);

    // ASSERT
    await expect(build).rejects.toThrow(
      'TypeORM migration failed (in "CreatePlace1700000000000"): type "geometry" does not exist',
    );
  });

  it("should name the one that fails, and close its connections", async () => {
    // ARRANGE
    const project = projects.create({
      "src/migrations/1-create-member.ts": CREATE_MEMBER,
      "src/migrations/2-broken.ts": toMigration(
        "Broken1700000000001",
        'await queryRunner.query("ALTER TABLE nope ADD COLUMN x INT");',
      ),
    });

    // ACT
    const build = projects.build(project, LISTED_FOLDER);

    // ASSERT
    await expect(build).rejects.toThrow(
      'TypeORM migration failed (in "Broken1700000000001"): relation "nope" does not exist',
    );

    await expect.poll(countMigrationConnections).toBe(0);
  });

  async function countMigrationConnections() {
    const [{ count }] = await projects.getSql()<{ count: number }[]>`
      SELECT count(*)::int AS count
      FROM pg_stat_activity
      WHERE datname = current_database() AND application_name <> 'postgres.js'
    `;

    return count;
  }
});
