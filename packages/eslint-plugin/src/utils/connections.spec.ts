import type { PostgresDatabaseHost } from "@ts-safeql/engine";
import { TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import { buildWorkerRequest, useWorkerProjectDir } from "../workers/check-sql.worker.test-utils";
import { buildMigrationsDatabaseUrl, ConnectionOpener } from "./connections";

type PluginSource = Readonly<{ name: string; hooks: string }>;

describe("ConnectionOpener", () => {
  const projectDir = useWorkerProjectDir();
  const provisioner = new TestDatabaseProvisioner();
  const databaseNames: string[] = [];

  afterAll(() => Promise.all(databaseNames.map((name) => provisioner.removeDatabase(name))));

  it("should leave no session open when a migration fails", async () => {
    // ARRANGE
    const migrationsDir = writeMigrations({ "1.sql": "CREATE TABLE a ()", "2.sql": "CREATE oops" });
    const connection = buildMigrationsConnection(migrationsDir);
    const opening = new ConnectionOpener().open(buildWorkerRequest(projectDir(), connection));

    // ACT
    const failure = await opening.catch((error: unknown) => error);

    // ASSERT
    expect(failure).toMatchObject({ fatal: { kind: "invalid-migration" } });
    await expect.poll(() => listSessions(connection.databaseName)).toEqual([]);
  });

  it("should run migrations under the server's statement timeout", async () => {
    // ARRANGE
    const migrationsDir = writeMigrations({
      "1.sql": "CREATE TABLE seen AS SELECT current_setting('statement_timeout') AS timeout",
    });

    const connection = buildMigrationsConnection(migrationsDir);
    const connectionUrl = `${connection.connectionUrl}?statement_timeout=7000`;
    const request = buildWorkerRequest(projectDir(), { ...connection, connectionUrl });
    const opener = new ConnectionOpener();

    // ACT
    await opener.open(request);
    await opener.close(request);

    // ASSERT
    const seen = await readRows(connection.databaseName, "SELECT timeout FROM seen");
    expect(seen).toEqual([{ timeout: "7s" }]);
  });

  it("should read an absolute migrations folder that packages of a monorepo share", async () => {
    // ARRANGE
    const migrationsDir = writeMigrations({ "1.sql": "CREATE TABLE shared (id INT)" });
    const connection = buildMigrationsConnection(path.join(projectDir(), migrationsDir));
    const otherPackage = fs.mkdtempSync(path.join(projectDir(), "package-"));
    const request = buildWorkerRequest(otherPackage, connection);
    const opener = new ConnectionOpener();

    // ACT
    await opener.open(request);
    await opener.close(request);

    // ASSERT
    const tables = await readRows(connection.databaseName, "SELECT to_regclass('shared') AS name");
    expect(tables).toEqual([{ name: "shared" }]);
  });

  it("should build a migrations database once for all connections that open together", async () => {
    // ARRANGE
    const migrationsDir = writeMigrations({});
    const log = path.join(projectDir(), "builds.log");

    const plugin = writePlugin({
      name: "logging",
      hooks: `migrate: async ({ sql }) => {
        process.getBuiltinModule("node:fs").appendFileSync(${JSON.stringify(log)}, "built;");
        await sql.unsafe("SELECT pg_sleep(0.2)");
      }`,
    });

    const connection = { ...buildMigrationsConnection(migrationsDir), plugins: [plugin] };
    const request = buildWorkerRequest(projectDir(), connection);
    const openers = [new ConnectionOpener(), new ConnectionOpener(), new ConnectionOpener()];

    // ACT
    await Promise.all(openers.map((opener) => opener.open(request)));

    // ASSERT
    await Promise.all(openers.map((opener) => opener.close(request)));
    expect(fs.readFileSync(log, "utf8")).toBe("built;");
  });

  it("should wait for a build that takes longer than the statement timeout", async () => {
    // ARRANGE
    const pause = "SELECT pg_sleep(0.7)";
    const migrationsDir = writeMigrations({ "1.sql": pause, "2.sql": pause });
    const connection = buildMigrationsConnection(migrationsDir);
    const connectionUrl = `${connection.connectionUrl}?statement_timeout=1000`;
    const request = buildWorkerRequest(projectDir(), { ...connection, connectionUrl });
    const openers = [new ConnectionOpener(), new ConnectionOpener()];

    // ACT
    const opened = await Promise.allSettled(openers.map((opener) => opener.open(request)));

    // ASSERT
    await Promise.all(openers.map((opener) => opener.close(request)));
    expect(opened.map(({ status }) => status)).toEqual(["fulfilled", "fulfilled"]);
  });

  it("should use the migrations database of an earlier run until a migration changes", async () => {
    // ARRANGE
    const migrationsDir = writeMigrations({ "1.sql": "CREATE TABLE member (id INT)" });
    const connection = buildMigrationsConnection(migrationsDir);
    const request = buildWorkerRequest(projectDir(), connection);

    const run = async () => {
      const opener = new ConnectionOpener();
      await opener.open(request);
      await opener.close(request);
      return await readDatabaseIds(connection.databaseName);
    };

    // ACT
    const built = await run();
    const reused = await run();
    fs.writeFileSync(path.join(projectDir(), migrationsDir, "2.sql"), "CREATE TABLE team ()");
    const rebuilt = await run();

    // ASSERT
    expect(reused).toEqual(built);
    expect(rebuilt).not.toEqual(built);
  });

  it("should keep one migrations database for requests that differ in watch mode", async () => {
    // ARRANGE
    const connection = buildMigrationsConnection(writeMigrations({ "1.sql": "SELECT 1" }));
    const request = buildWorkerRequest(projectDir(), connection);
    const opener = new ConnectionOpener();
    const opened = await opener.open(request);

    // ACT
    const reopened = await opener.open({
      ...request,
      connection: { ...connection, watchMode: true },
    });

    // ASSERT
    expect(reopened.host).toBe(opened.host);
    await opener.close(request);
  });

  it("should rebuild every database of a migrations folder that changes", async () => {
    // ARRANGE
    const migrationsDir = writeMigrations({ "1.sql": "SELECT 1" });
    const opener = new ConnectionOpener();

    const requests = [1, 2].map(() => {
      const connection = { ...buildMigrationsConnection(migrationsDir), watchMode: true };
      return buildWorkerRequest(projectDir(), connection);
    });

    const openHosts = () => {
      return Promise.all(requests.map(async (request) => (await opener.open(request)).host));
    };

    const [first, second] = await openHosts();

    // ACT
    const rebuilt = await vi.waitFor(
      async () => {
        const file = path.join(projectDir(), migrationsDir, `${crypto.randomUUID()}.sql`);
        fs.writeFileSync(file, "SELECT 1");
        const hosts = await openHosts();
        expect(hosts).not.toContain(first);
        expect(hosts).not.toContain(second);
        return hosts;
      },
      { timeout: 20_000, interval: 300 },
    );

    // ASSERT
    expect(rebuilt).toHaveLength(2);
    await Promise.all(requests.map((request) => opener.close(request)));
  });

  it("should rebuild a database when a replaced migrations folder changes", async () => {
    // ARRANGE
    const migrationsDir = writeMigrations({ "1.sql": "SELECT 1" });
    const directory = path.join(projectDir(), migrationsDir);
    const request = buildWatchRequest(migrationsDir);
    const opener = new ConnectionOpener();
    await opener.open(request);
    fs.rmSync(directory, { recursive: true });
    fs.mkdirSync(directory);
    const { host } = await opener.open(request);

    // ACT
    const rebuilt = await openAfterWrites({ opener, request, directory, host });

    // ASSERT
    expect(rebuilt).not.toBe(host);
    await opener.close(request);
  });

  it("should rebuild a database when a folder linked into its migrations changes", async () => {
    // ARRANGE
    const linkedDir = writeMigrations({});
    const nested = path.join(projectDir(), linkedDir, "nested");
    fs.mkdirSync(nested);
    const migrationsDir = writeMigrations({});

    fs.symlinkSync(
      path.join(projectDir(), linkedDir),
      path.join(projectDir(), migrationsDir, "linked"),
    );

    const request = buildWatchRequest(migrationsDir);
    const opener = new ConnectionOpener();
    const { host } = await opener.open(request);

    // ACT
    const rebuilt = await openAfterWrites({ opener, request, directory: nested, host });

    // ASSERT
    expect(rebuilt).not.toBe(host);
    await opener.close(request);
  });

  it("should keep watching when a linked folder vanishes while its watch starts", async () => {
    // ARRANGE
    const linkedDir = writeMigrations({});
    const migrationsDir = writeMigrations({});
    const directory = path.join(projectDir(), migrationsDir);
    fs.symlinkSync(path.join(projectDir(), linkedDir), path.join(directory, "linked"));
    let calls = 0;

    const watchFolder = ((...args: Parameters<typeof fs.watch>) => {
      calls++;

      if (calls === 2) {
        throw Object.assign(new Error("gone"), { code: "ENOENT" });
      }

      return fs.watch(...args);
    }) as typeof fs.watch;

    const request = buildWatchRequest(migrationsDir);
    const opener = new ConnectionOpener({ watchFolder });

    // ACT
    const { host } = await opener.open(request);

    // ASSERT
    const rebuilt = await openAfterWrites({ opener, request, directory, host });
    expect(rebuilt).not.toBe(host);
    await opener.close(request);
  });

  it("should keep a database open for its request when a migration is saved", async () => {
    // ARRANGE
    const migrationsDir = writeMigrations({});
    const file = path.join(projectDir(), migrationsDir, "saved.sql");

    const plugin = writePlugin({
      name: "saving",
      hooks: `
        async migrate() {
          await new Promise((resolve) => setTimeout(resolve, 300));
          require("node:fs").writeFileSync(${JSON.stringify(file)}, "SELECT 1");
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      `,
    });

    const connection = { ...buildMigrationsConnection(migrationsDir), watchMode: true };
    const request = buildWorkerRequest(projectDir(), { ...connection, plugins: [plugin] });
    const opener = new ConnectionOpener();

    // ACT
    const opened = await opener.open(request);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const { serverVersion } = await opened.host.getSnapshot();
    const reopened = await opener.open(request);

    // ASSERT
    expect(serverVersion).toBeGreaterThan(0);
    expect(reopened.host).not.toBe(opened.host);
    await opener.close(request);
  });

  it("should reuse a plugin connection whose cacheKey is already open", async () => {
    // ARRANGE
    const connecting = writePlugin({
      name: "connecting",
      hooks: `createConnection: { cacheKey: "shared", handler: async () => postgres() }`,
    });

    const hookless = writePlugin({ name: "hookless", hooks: "" });
    const opener = new ConnectionOpener();
    const alone = buildWorkerRequest(projectDir(), { kind: "plugins", plugins: [connecting] });

    const combined = buildWorkerRequest(projectDir(), {
      kind: "plugins",
      plugins: [connecting, hookless],
    });

    // ACT
    const opened = await opener.open(alone);
    const reopened = await opener.open(combined);

    // ASSERT
    expect(reopened.host).toBe(opened.host);
    await opener.close(alone);
  });

  it("should finish closing when a plugin's connection fails to end", async () => {
    // ARRANGE
    const plugin = writePlugin({
      name: "unclosable",
      hooks: `createConnection: {
        cacheKey: "unclosable",
        handler: async () => Object.assign(postgres(), { end: () => Promise.reject(new Error("lost")) }),
      }`,
    });

    const request = buildWorkerRequest(projectDir(), { kind: "plugins", plugins: [plugin] });
    const opener = new ConnectionOpener();
    const opened = await opener.open(request);

    // ACT
    await opener.close(request);
    const reopened = await opener.open(request);

    // ASSERT
    expect(reopened.host).not.toBe(opened.host);
  });

  it("should name a plugin whose connection hook throws before it returns a promise", async () => {
    // ARRANGE
    const plugin = writePlugin({
      name: "throwing",
      hooks: `createConnection: { cacheKey: "throwing", handler() { throw new Error("no token"); } }`,
    });

    const request = buildWorkerRequest(projectDir(), { kind: "plugins", plugins: [plugin] });

    // ACT
    const failure = await new ConnectionOpener().open(request).catch((error: unknown) => error);

    // ASSERT
    expect(failure).toMatchObject({ fatal: { kind: "plugin", plugin: "throwing" } });
  });

  it("should apply migrations to a plugin's database when no server is running", async () => {
    // ARRANGE
    const { databaseName, plugin } = await createPluginDatabase();
    const migrationsDir = writeMigrations({ "1.sql": "CREATE TABLE member (id int NOT NULL)" });
    const request = buildPluginDatabaseRequest(migrationsDir, [plugin]);
    const opener = new ConnectionOpener();

    // ACT
    await opener.open(request);
    await opener.close(request);
    const members = await readRows(databaseName, "SELECT * FROM member");
    const sessions = await listSessions(databaseName);

    // ASSERT
    expect(members).toEqual([]);
    expect(sessions).toEqual([]);
  });

  it("should drop the settings a migration leaves in a plugin's database", async () => {
    // ARRANGE
    const { plugin } = await createPluginDatabase();

    const migrationsDir = writeMigrations({
      "1.sql": "CREATE TABLE member (id int); SELECT set_config('search_path', '', false)",
    });

    const request = buildPluginDatabaseRequest(migrationsDir, [plugin]);
    const opener = new ConnectionOpener();

    // ACT
    const { host } = await opener.open(request);
    const replies = await host.resolveRequests([{ id: "0", sql: "SELECT id FROM member" }]);
    await opener.close(request);

    // ASSERT
    expect(replies.get("0")).toMatchObject({ kind: "described" });
  });

  it("should keep a server's and a plugin's database of one migrations folder apart", async () => {
    // ARRANGE
    const { databaseName, plugin } = await createPluginDatabase();
    const migrationsDir = writeMigrations({ "1.sql": "CREATE TABLE member (id int)" });
    const connection = buildMigrationsConnection(migrationsDir);
    const onServer = buildWorkerRequest(projectDir(), connection);
    const onPlugin = buildWorkerRequest(projectDir(), { ...connection, plugins: [plugin] });
    const opener = new ConnectionOpener();

    // ACT
    await opener.open(onServer);
    await opener.open(onPlugin);
    await opener.close(onServer);
    await opener.close(onPlugin);
    const members = await readRows(databaseName, "SELECT * FROM member");
    const sessions = await listSessions(databaseName);

    // ASSERT
    expect(members).toEqual([]);
    expect(sessions).toEqual([]);
  });

  it("should close a plugin's database when a migration fails", async () => {
    // ARRANGE
    const { databaseName, plugin } = await createPluginDatabase();
    const request = buildPluginDatabaseRequest(writeMigrations({ "1.sql": "CREATE oops" }), [
      plugin,
    ]);

    // ACT
    const failure = await new ConnectionOpener().open(request).catch((error: unknown) => error);

    // ASSERT
    expect(failure).toMatchObject({ fatal: { kind: "invalid-migration" } });
    await expect.poll(() => listSessions(databaseName)).toEqual([]);
  });

  it("should run a plugin's migrations on another plugin's database", async () => {
    // ARRANGE
    const { plugin } = await createPluginDatabase();

    const migrating = writePlugin({
      name: "migrating",
      hooks: `migrate: async ({ sql }) => { await sql.unsafe("CREATE TABLE member (id int)"); }`,
    });

    const request = buildPluginDatabaseRequest(writeMigrations({}), [plugin, migrating]);
    const opener = new ConnectionOpener();

    // ACT
    const { host } = await opener.open(request);
    const replies = await host.resolveRequests([{ id: "0", sql: "SELECT id FROM member" }]);
    await opener.close(request);

    // ASSERT
    expect(replies.get("0")).toMatchObject({ kind: "described" });
  });

  it("should run the .sql files when a plugin finds no migrations of its own", async () => {
    // ARRANGE
    const { plugin } = await createPluginDatabase();
    const migrating = writePlugin({ name: "undecided", hooks: "migrate: async () => false" });
    const migrationsDir = writeMigrations({ "1.sql": "CREATE TABLE member (id int)" });
    const request = buildPluginDatabaseRequest(migrationsDir, [plugin, migrating]);
    const opener = new ConnectionOpener();

    // ACT
    const { host } = await opener.open(request);
    const replies = await host.resolveRequests([{ id: "0", sql: "SELECT id FROM member" }]);
    await opener.close(request);

    // ASSERT
    expect(replies.get("0")).toMatchObject({ kind: "described" });
  });

  it("should build a database for each configuration of a plugin that runs migrations", async () => {
    // ARRANGE
    const { plugin } = await createPluginDatabase();

    const migrating = writePlugin({
      name: "configurable",
      hooks: `migrate: async ({ sql }) => { await sql.unsafe("CREATE TABLE " + config.table + " (id int)"); }`,
    });

    const member = { ...migrating, config: { table: "member" } };
    const note = { ...migrating, config: { table: "note" } };
    const migrationsDir = writeMigrations({});
    const memberRequest = buildPluginDatabaseRequest(migrationsDir, [plugin, member]);
    const noteRequest = buildPluginDatabaseRequest(migrationsDir, [plugin, note]);
    const opener = new ConnectionOpener();

    // ACT
    await opener.open(memberRequest);
    const { host } = await opener.open(noteRequest);
    const replies = await host.resolveRequests([{ id: "0", sql: "SELECT id FROM note" }]);
    await opener.close(memberRequest);
    await opener.close(noteRequest);

    // ASSERT
    expect(replies.get("0")).toMatchObject({ kind: "described" });
  });

  it("should name a plugin that needs the URL of a database that has none", async () => {
    // ARRANGE
    const { plugin } = await createPluginDatabase();

    const migrating = writePlugin({
      name: "needs-url",
      hooks: "migrate: async ({ databaseUrl }) => { postgres(databaseUrl); }",
    });

    const request = buildPluginDatabaseRequest(writeMigrations({}), [plugin, migrating]);

    // ACT
    const failure = await new ConnectionOpener().open(request).catch((error: unknown) => error);

    // ASSERT
    expect(failure).toMatchObject({ fatal: { kind: "plugin", plugin: "needs-url" } });
  });

  function writeMigrations(files: Record<string, string>): string {
    const migrationsDir = `migrations-${crypto.randomUUID()}`;
    fs.mkdirSync(path.join(projectDir(), migrationsDir));

    for (const [name, sql] of Object.entries(files)) {
      fs.writeFileSync(path.join(projectDir(), migrationsDir, name), sql);
    }

    return migrationsDir;
  }

  function buildWatchRequest(migrationsDir: string) {
    const connection = { ...buildMigrationsConnection(migrationsDir), watchMode: true };
    return buildWorkerRequest(projectDir(), connection);
  }

  function openAfterWrites(
    params: Readonly<{
      opener: ConnectionOpener;
      request: ReturnType<typeof buildWatchRequest>;
      directory: string;
      host: PostgresDatabaseHost;
    }>,
  ) {
    const { opener, request, directory, host } = params;

    return vi.waitFor(
      async () => {
        fs.writeFileSync(path.join(directory, `${crypto.randomUUID()}.sql`), "SELECT 1");
        const reopened = await opener.open(request);
        expect(reopened.host).not.toBe(host);
        return reopened.host;
      },
      { timeout: 10_000, interval: 300 },
    );
  }

  function buildMigrationsConnection(migrationsDir: string) {
    const databaseName = `safeql_connections_${crypto.randomUUID().replaceAll("-", "_")}`;
    databaseNames.push(databaseName);

    return {
      kind: "migrations",
      migrationsDir,
      connectionUrl: provisioner.serverUrl,
      databaseName,
      watchMode: false,
      plugins: [],
    } as const;
  }

  function writePlugin({ name, hooks }: PluginSource) {
    const file = path.join(projectDir(), `${name}.ts`);

    fs.writeFileSync(
      file,
      `import postgres from "postgres"; export default { factory: (config) => ({ name: "${name}", ${hooks} }) };`,
    );

    return { package: file, config: {} };
  }

  async function createPluginDatabase() {
    const databaseName = provisioner.generateDatabaseName();
    const database = await provisioner.create({ databaseName });
    await database.sql.end();
    databaseNames.push(databaseName);

    const plugin = writePlugin({
      name: databaseName,
      hooks: `createShadowDatabase: async () => postgres(${JSON.stringify(database.url)}, { max: 1 })`,
    });

    return { databaseName, plugin };
  }

  function buildPluginDatabaseRequest(
    migrationsDir: string,
    plugins: ReturnType<typeof writePlugin>[],
  ) {
    const connectionUrl = "postgres://postgres:postgres@localhost:1/postgres";
    const connection = { ...buildMigrationsConnection(migrationsDir), connectionUrl, plugins };
    return buildWorkerRequest(projectDir(), connection);
  }

  function listSessions(databaseName: string) {
    return readRows(
      "postgres",
      `SELECT pid FROM pg_stat_activity WHERE datname = '${databaseName}'`,
    );
  }

  function readDatabaseIds(databaseName: string) {
    return readRows("postgres", `SELECT oid FROM pg_database WHERE datname = '${databaseName}'`);
  }

  async function readRows(databaseName: string, query: string) {
    const sql = postgres(buildMigrationsDatabaseUrl(provisioner.serverUrl, databaseName));

    try {
      return [...(await sql.unsafe(query))];
    } finally {
      await sql.end();
    }
  }
});
