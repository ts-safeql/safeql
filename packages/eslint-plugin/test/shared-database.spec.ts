import { TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import dedent from "dedent";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { EslintProject } from "./eslint-project";

const FILE_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8];
const MISSING_COLUMN = 'Invalid Query: column "nickname" does not exist';

describe("a database that several ESLint processes and threads need", { timeout: 120_000 }, () => {
  const provisioner = new TestDatabaseProvisioner();
  const server = postgres(provisioner.serverUrl, { onnotice: () => {} });
  const databaseNames: string[] = [];
  const projects: EslintProject[] = [];

  afterEach(async () => {
    projects.splice(0).forEach(({ folder }) => fs.rmSync(folder, { recursive: true }));
    await Promise.all(databaseNames.splice(0).map((name) => provisioner.removeDatabase(name)));
  });

  afterAll(() => server.end());

  it("should be built once for the threads of a run", async () => {
    // ARRANGE
    const { project } = createProject();

    project.write({
      "migrations/1.sql": "CREATE TABLE member (id INT); SELECT pg_sleep(0.5);",
      ...toQueries("SELECT id, nickname FROM member"),
    });

    // ACT
    const messages = await project.run("--concurrency", "3");

    // ASSERT
    expect(messages).toEqual(FILE_NUMBERS.map(() => MISSING_COLUMN));
  });

  it("should be used by the next process as it is while its migrations stay the same", async () => {
    // ARRANGE
    const { project, databaseName } = createProject();

    project.write({
      "migrations/1.sql": "CREATE TABLE member (id INT)",
      "src/1.ts": "sql`SELECT nickname FROM member`;",
    });

    const first = await project.run();
    const built = await findDatabaseId(databaseName);

    // ACT
    const second = await project.run();

    // ASSERT
    const used = await findDatabaseId(databaseName);
    expect([first, second]).toEqual([[MISSING_COLUMN], [MISSING_COLUMN]]);
    expect(used).toBe(built);
  });

  it.each([
    { change: "edited", file: "migrations/2.sql" },
    { change: "added", file: "migrations/more/3.sql" },
  ])("should be built again when a migration is $change between two runs", async ({ file }) => {
    // ARRANGE
    const { project, databaseName } = createProject();

    project.write({
      "migrations/1.sql": "CREATE TABLE member (id INT)",
      "migrations/2.sql": "CREATE TABLE team (id INT)",
      "src/1.ts": "sql`SELECT id FROM member`;",
    });

    await project.run();
    const built = await findDatabaseId(databaseName);

    // ACT
    project.write({ [file]: "ALTER TABLE member ADD nickname TEXT" });
    await project.run();

    // ASSERT
    const rebuilt = await findDatabaseId(databaseName);
    expect(rebuilt).not.toBe(built);
  });

  it("should be built again after a build that was interrupted", async () => {
    // ARRANGE
    const { project, databaseName } = createProject();
    const gate = generateDatabaseName();

    project.write({
      "migrations/1.sql": "CREATE TABLE member (id INT)",
      "migrations/2.sql": buildWaitingMigration(gate),
      "migrations/3.sql": "ALTER TABLE member ADD nickname TEXT",
      "src/1.ts": "sql`INSERT INTO member (nickname) VALUES ('ann')`;",
    });

    const interrupted = project.start();
    interrupted.messages.catch(() => undefined);
    await expect.poll(() => isWaiting(databaseName), { timeout: 20_000 }).toBe(true);

    // ACT
    interrupted.process.kill("SIGKILL");
    await server.unsafe(`CREATE DATABASE ${gate}`);
    const messages = await project.run();

    // ASSERT
    expect(messages).toEqual([]);
  });

  it.each([
    { hook: "a migrate hook", options: { migrationsDir: "migrations" }, member: "migrate: build" },
    {
      hook: "a buildDatabase hook without a version",
      options: {},
      member: "buildDatabase: { cacheKey: () => 'member', handler: build, listFiles: () => [] }",
    },
  ])("should be built by $hook once per process, for all of its threads", async (example) => {
    // ARRANGE
    const { project, databaseName } = createProject();
    const log = path.join(project.folder, "builds.log");

    project.configure({
      connectionUrl: provisioner.serverUrl,
      databaseName,
      plugins: [{ package: "./plugin.cjs" }],
      ...example.options,
    });

    project.write({
      "migrations/1.txt": "",
      "plugin.cjs": dedent`
        const { appendFileSync } = require("node:fs");

        const build = async ({ sql }) => {
          appendFileSync(${JSON.stringify(log)}, "built;");
          await sql.unsafe("CREATE TABLE member (id INT)");
          return {};
        };

        module.exports = { factory: () => ({ name: "logged", ${example.member} }) };
      `,
      ...toQueries("SELECT nickname FROM member"),
    });

    // ACT
    const first = await project.run("--concurrency", "3");
    const buildsOfFirst = fs.readFileSync(log, "utf8");
    const second = await project.run("--concurrency", "3");
    const buildsOfBoth = fs.readFileSync(log, "utf8");

    // ASSERT
    const expected = FILE_NUMBERS.map(() => MISSING_COLUMN);
    expect([first, second]).toEqual([expected, expected]);
    expect(buildsOfFirst).toBe("built;");
    expect(buildsOfBoth).toBe("built;built;");
  });

  it("should be built for a role that can't lock it or read what it was built from", async () => {
    // ARRANGE
    const { project, databaseName } = createProject();
    const role = generateDatabaseName();
    const limited = await provisioner.create();

    await limited.sql.unsafe(`
      CREATE ROLE ${role} LOGIN CREATEDB PASSWORD 'secret';
      REVOKE EXECUTE ON FUNCTION pg_advisory_xact_lock(bigint) FROM PUBLIC;
      REVOKE EXECUTE ON FUNCTION shobj_description(oid, name) FROM PUBLIC;
    `);

    const connectionUrl = new URL(limited.url);
    connectionUrl.username = role;
    connectionUrl.password = "secret";

    project.configure({
      connectionUrl: connectionUrl.href,
      databaseName,
      migrationsDir: "migrations",
    });

    project.write({
      "migrations/1.sql": "CREATE TABLE member (id INT)",
      "src/1.ts": "sql`SELECT nickname FROM member`;",
    });

    // ACT
    const runs = [await project.run(), await project.run()];

    // ASSERT
    await limited.remove();
    await provisioner.removeDatabase(databaseName);
    await server.unsafe(`DROP ROLE ${role}`);
    expect(runs).toEqual([[MISSING_COLUMN], [MISSING_COLUMN]]);
  });

  function createProject() {
    const databaseName = generateDatabaseName();

    const project = new EslintProject({
      connectionUrl: provisioner.serverUrl,
      databaseName,
      migrationsDir: "migrations",
    });

    projects.push(project);
    return { project, databaseName };
  }

  function generateDatabaseName(): string {
    const name = `safeql_shared_${crypto.randomUUID().replaceAll("-", "_")}`;
    databaseNames.push(name);
    return name;
  }

  async function findDatabaseId(databaseName: string): Promise<number> {
    const [{ oid }] = await server`SELECT oid FROM pg_database WHERE datname = ${databaseName}`;
    return oid;
  }

  async function isWaiting(databaseName: string): Promise<boolean> {
    const rows = await server`
      SELECT FROM pg_stat_activity WHERE datname = ${databaseName} AND query LIKE '%pg_sleep%'
    `;

    return rows.length > 0;
  }
});

function toQueries(query: string): Record<string, string> {
  return Object.fromEntries(FILE_NUMBERS.map((number) => [`src/${number}.ts`, `sql\`${query}\`;`]));
}

function buildWaitingMigration(databaseName: string): string {
  return dedent`
    DO $$ BEGIN
      WHILE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${databaseName}') LOOP
        PERFORM pg_sleep(0.05);
      END LOOP;
    END $$
  `;
}
