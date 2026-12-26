import dedent from "dedent";
import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { type TestDatabaseHandle, TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import type { Sql } from "postgres";
import plugin from "../src/index";

const CREATE_LOG = `export async function up(db) { await db.schema.createTable("log").addColumn("name", "text").execute(); }\n`;
const INSERT_LOG = `export async function up(db) { await db.insertInto("log").values({ name: "second" }).execute(); }\n`;

describe("the migrate hook", () => {
  const applicationName = "safeql_kysely_migrate_test";
  const folders: string[] = [];
  let testDatabase!: TestDatabaseHandle;
  let sql!: Sql;
  let databaseUrl!: string;

  beforeAll(async () => {
    testDatabase = await new TestDatabaseProvisioner().create();
    sql = testDatabase.sql;
    const url = new URL(testDatabase.url);
    url.searchParams.set("application_name", applicationName);
    databaseUrl = url.toString();
  });

  afterEach(async () => {
    for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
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

  it("should close its connections after migrating", async () => {
    // ARRANGE
    const migrationsDir = createFolder({ "0001_first.ts": CREATE_LOG });

    // ACT
    await runMigrations(migrationsDir);
    const tables = await sql`select to_regclass('log') as log`;

    // ASSERT
    expect(tables).toEqual([{ log: "log" }]);
    await expect.poll(countMigrationConnections).toBe(0);
  });

  it("should close its connections when a migration fails", async () => {
    // ARRANGE
    const migrationsDir = createFolder({
      "0001_fail.ts": `export async function up() { throw new Error("boom"); }\n`,
    });

    // ACT
    const migration = runMigrations(migrationsDir);

    // ASSERT
    await expect(migration).rejects.toThrow('Kysely migration failed (in "0001_fail"): boom');
    await expect.poll(countMigrationConnections).toBe(0);
  });

  async function emptyDatabase() {
    await sql.unsafe("drop schema public cascade; create schema public;");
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

  async function countMigrationConnections() {
    const [{ count }] = await sql<{ count: number }[]>`
      select count(*)::int as count from pg_stat_activity where application_name = ${applicationName}
    `;

    return count;
  }
});
