import dedent from "dedent";
import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type TestDatabaseHandle, TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import postgres, { type Sql } from "postgres";
import plugin from "../src/index";

const CREATE_LOG = `export async function up(db) { await db.schema.createTable("log").addColumn("name", "text").execute(); }\n`;
const INSERT_LOG = `export async function up(db) { await db.insertInto("log").values({ name: "second" }).execute(); }\n`;

describe("the migrate hook", () => {
  const folders: string[] = [];
  let testDatabase!: TestDatabaseHandle;
  let sql!: Sql;

  beforeAll(async () => {
    testDatabase = await new TestDatabaseProvisioner().create();
  });

  beforeEach(() => {
    sql = postgres(testDatabase.url, { max: 1, fetch_types: false, onnotice: () => {} });
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
    await sql.end();
    await emptyDatabase();
  });

  afterAll(async () => {
    await testDatabase.remove();
  });

  it("should run TypeScript migrations in alpha-numeric order, ignoring other files", async () => {
    // ARRANGE
    const migrationsDir = createFolder({
      "0002_second.ts": INSERT_LOG,
      "0001_first.ts": CREATE_LOG,
      "types.d.ts": "export type X = number;\n",
      "README.md": "# not a migration\n",
    });

    // ACT
    await runMigrations(migrationsDir);
    const applied = await listAppliedMigrations();
    const logged = await sql<{ name: string }[]>`select name from log`;

    // ASSERT
    expect(applied).toEqual(["0001_first", "0002_second"]);
    expect(logged).toEqual([{ name: "second" }]);
  });

  it("should read a folder given relative to the working directory", async () => {
    // ARRANGE
    const migrationsDir = createFolder({ "0001_first.ts": CREATE_LOG });

    // ACT
    await runMigrations(path.relative(process.cwd(), migrationsDir));
    const applied = await listAppliedMigrations();

    // ASSERT
    expect(applied).toEqual(["0001_first"]);
  });

  it("should apply nothing from a folder with no migrations", async () => {
    // ARRANGE
    const migrationsDir = createFolder({});

    // ACT
    await runMigrations(migrationsDir);
    const applied = await listAppliedMigrations();

    // ASSERT
    expect(applied).toEqual([]);
  });

  it("should run a migration that exports `up` and `down` as its default export", async () => {
    // ARRANGE
    const migrationsDir = createFolder({
      "0001_first.ts": dedent`
        export default {
          up: async (db) => { await db.schema.createTable("log").addColumn("name", "text").execute(); },
          down: async () => {},
        };
      `,
    });

    // ACT
    await runMigrations(migrationsDir);
    const tables = await sql`select to_regclass('log') as log`;

    // ASSERT
    expect(tables).toEqual([{ log: "log" }]);
  });

  it("should create camelCase names in snake_case with the camelCase option", async () => {
    // ARRANGE
    const migrationsDir = createFolder({
      "0001_first.ts": dedent`
        export async function up(db) {
          await db.schema.createTable("userLog").addColumn("firstName", "text").execute();
        }
      `,
    });

    // ACT
    await runMigrations(migrationsDir, { camelCase: true });

    const columns =
      await sql`select column_name from information_schema.columns where table_name = 'user_log'`;

    // ASSERT
    expect(columns).toEqual([{ column_name: "first_name" }]);
  });

  it("should run the current version of a migration that was edited since the last run", async () => {
    // ARRANGE
    const migrationsDir = createFolder({ "0001_first.ts": createTable("before") });
    await runMigrations(migrationsDir);
    await emptyDatabase();
    fs.writeFileSync(path.join(migrationsDir, "0001_first.ts"), createTable("after"));

    // ACT
    await runMigrations(migrationsDir);
    const tables = await sql`select to_regclass('before') as before, to_regclass('after') as after`;

    // ASSERT
    expect(tables).toEqual([{ before: null, after: "after" }]);
  });

  it.each([
    { how: "at the top", migration: `export { up } from "../helper";` },
    {
      how: "with require() in `up`",
      migration: `export async function up(db) { await require("../helper").up(db); }`,
    },
  ])("should run the current version of a file that a migration loads $how", async (example) => {
    // ARRANGE
    const folder = createFolder({ "helper.ts": createTable("before") });
    const migrationsDir = path.join(folder, "migrations");
    fs.mkdirSync(migrationsDir);
    fs.writeFileSync(path.join(migrationsDir, "0001_first.ts"), example.migration);
    await runMigrations(migrationsDir);
    await emptyDatabase();
    fs.writeFileSync(path.join(folder, "helper.ts"), createTable("after"));

    // ACT
    await runMigrations(migrationsDir);
    const tables = await sql`select to_regclass('before') as before, to_regclass('after') as after`;

    // ASSERT
    expect(tables).toEqual([{ before: null, after: "after" }]);
  });

  it("should fail on a missing folder, like the built-in .sql runner", async () => {
    // ARRANGE
    const migrationsDir = path.join(createFolder({}), "does-not-exist");

    // ACT
    const migration = runMigrations(migrationsDir);

    // ASSERT
    await expect(migration).rejects.toThrow("ENOENT");
  });

  it("should fail when two files share a migration name", async () => {
    // ARRANGE
    const migrationsDir = createFolder({
      "0001_first.ts": "export async function up() {}\n",
      "0001_first.js": "exports.up = async () => {};\n",
    });

    // ACT
    const migration = runMigrations(migrationsDir);

    // ASSERT
    await expect(migration).rejects.toThrow('Duplicate Kysely migration name "0001_first"');
  });

  it("should fail when a migration has no `up` function", async () => {
    // ARRANGE
    const migrationsDir = createFolder({ "0001_first.ts": "export const up = 1;\n" });

    // ACT
    const migration = runMigrations(migrationsDir);

    // ASSERT
    await expect(migration).rejects.toThrow("must export an `up` function");
  });

  it("should store the values that node-postgres stores", async () => {
    // ARRANGE
    const migrationsDir = createFolder({
      "0001_first.ts": dedent`
        import { sql } from "kysely";

        export async function up(db) {
          await sql\`create table setting (text_json jsonb, object_json jsonb, tags text[], saved_at timestamptz, note text)\`.execute(db);
          await db.insertInto("setting").values({
            text_json: JSON.stringify({ a: 1 }),
            object_json: { b: 2 },
            tags: ["plain", 'quoted " and , comma', null],
            saved_at: new Date("2026-01-02T03:04:05Z"),
            note: null,
          }).execute();
        }
      `,
    });

    // ACT
    await runMigrations(migrationsDir);

    const settings = await sql`
      select text_json, object_json, to_json(tags) as tags, saved_at, note from setting
    `;

    // ASSERT
    expect(settings).toEqual([
      {
        text_json: { a: 1 },
        object_json: { b: 2 },
        tags: ["plain", 'quoted " and , comma', null],
        saved_at: new Date("2026-01-02T03:04:05Z"),
        note: null,
      },
    ]);
  });

  it("should store a date without a time zone in local time, like node-postgres", async () => {
    // ARRANGE
    vi.stubEnv("TZ", "America/New_York");

    const migrationsDir = createFolder({
      "0001_first.ts": dedent`
        import { sql } from "kysely";

        export async function up(db) {
          await sql\`create table visit (visited_at timestamp)\`.execute(db);
          await db.insertInto("visit").values({ visited_at: new Date("2026-01-02T03:04:05Z") }).execute();
        }
      `,
    });

    // ACT
    await runMigrations(migrationsDir);
    const visits = await sql`select visited_at::text from visit`;

    // ASSERT
    expect(visits).toEqual([{ visited_at: "2026-01-01 22:04:05" }]);
  });

  it("should let a migration read an array and write a value with `toPostgres`", async () => {
    // ARRANGE
    const migrationsDir = createFolder({
      "0001_first.ts": dedent`
        import { sql } from "kysely";

        export async function up(db) {
          await sql\`create table counter (total int)\`.execute(db);
          const { rows } = await sql\`select array[1, 2] as ids\`.execute(db);
          const total = rows[0].ids.reduce((sum, id) => sum + id, 0);
          await db.insertInto("counter").values({ total: { toPostgres: () => total } }).execute();
        }
      `,
    });

    // ACT
    await runMigrations(migrationsDir);
    const counters = await sql`select total from counter`;

    // ASSERT
    expect(counters).toEqual([{ total: 3 }]);
  });

  it("should leave its connection usable when a migration fails", async () => {
    // ARRANGE
    const migrationsDir = createFolder({
      "0001_fail.ts": dedent`
        export async function up(db) {
          await db.schema.createTable("log").addColumn("name", "text").execute();
          throw new Error("boom");
        }
      `,
    });

    // ACT
    const migration = runMigrations(migrationsDir);

    // ASSERT
    await expect(migration).rejects.toThrow('Kysely migration failed (in "0001_fail"): boom');
    expect(await sql`select to_regclass('log') as log`).toEqual([{ log: null }]);
  });

  async function emptyDatabase() {
    await testDatabase.sql.unsafe("drop schema public cascade; create schema public;");
  }

  function createTable(name: string): string {
    return `export async function up(db) { await db.schema.createTable("${name}").execute(); }\n`;
  }

  function createFolder(files: Record<string, string>): string {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "safeql-kysely-migrate-"));
    folders.push(folder);

    for (const [name, source] of Object.entries(files)) {
      fs.writeFileSync(path.join(folder, name), source);
    }

    return folder;
  }

  function runMigrations(migrationsDir: string, config?: { camelCase: boolean }) {
    const hooks = plugin.factory(config ?? {});
    const databaseUrl = testDatabase.url;
    return hooks.migrate?.({ databaseUrl, sql, migrationsDir, projectDir: process.cwd() });
  }

  async function listAppliedMigrations() {
    const [{ exists }] = await sql<{ exists: boolean }[]>`
      select to_regclass('kysely_migration') is not null as exists
    `;

    if (!exists) {
      return [];
    }

    const rows = await sql<{ name: string }[]>`select name from kysely_migration order by name`;
    return rows.map((row) => row.name);
  }
});
