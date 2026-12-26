import type { PostgresDatabaseHost } from "@ts-safeql/engine";
import { TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  buildPluginsConnection,
  buildWorkerRequest,
  useWorkerProjectDir,
} from "../workers/check-sql.worker.test-utils";
import { ConnectionOpener } from "./connections";
import { buildShadowDatabaseUrl } from "./shadow-database";

type PluginSource = Readonly<{ name: string; hooks: string }>;

type DatabasePluginOptions = Readonly<{ name: string; source: string }>;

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

  it("should build a database when its connectionUrl allows one connection", async () => {
    // ARRANGE
    const connection = buildMigrationsConnection(writeMigrations({ "1.sql": "SELECT 1" }));
    const connectionUrl = `${connection.connectionUrl}?max=1`;
    const request = buildWorkerRequest(projectDir(), { ...connection, connectionUrl });
    const opener = new ConnectionOpener();

    // ACT
    const { host } = await opener.open(request);

    // ASSERT
    const { serverVersion } = await host.getSnapshot();
    expect(serverVersion).toBeGreaterThan(0);
    await opener.close(request);
  });

  it("should read an absolute migrations folder that packages of a monorepo share", async () => {
    // ARRANGE
    const migrationsDir = writeMigrations({ "1.sql": "CREATE TABLE shared (id INT)" });
    const absolute = path.join(projectDir(), migrationsDir);
    const otherPackage = fs.mkdtempSync(path.join(projectDir(), "package-"));
    const connection = buildMigrationsConnection(absolute);
    const request = buildWorkerRequest(otherPackage, connection);
    const opener = new ConnectionOpener();

    // ACT
    await opener.open(request);
    await opener.close(request);

    // ASSERT
    const tables = await readRows(connection.databaseName, "SELECT to_regclass('shared') AS name");
    expect(tables).toEqual([{ name: "shared" }]);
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
    const alone = buildWorkerRequest(projectDir(), buildPluginsConnection([connecting]));

    const combined = buildWorkerRequest(
      projectDir(),
      buildPluginsConnection([connecting, hookless]),
    );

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

    const request = buildWorkerRequest(projectDir(), buildPluginsConnection([plugin]));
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

    const request = buildWorkerRequest(projectDir(), buildPluginsConnection([plugin]));

    // ACT
    const failure = await new ConnectionOpener().open(request).catch((error: unknown) => error);

    // ASSERT
    expect(failure).toMatchObject({ fatal: { kind: "plugin", plugin: "throwing" } });
  });

  it("should share a plugin's database between packages with the same files", async () => {
    // ARRANGE
    const source = path.join(projectDir(), "shared.txt");
    fs.writeFileSync(source, "CREATE TABLE shared ()");
    const connection = { ...buildDatabasePlugin({ name: "sharing", source }), databaseName: null };
    const otherPackage = fs.mkdtempSync(path.join(projectDir(), "package-"));
    const opener = new ConnectionOpener();
    const request = buildWorkerRequest(projectDir(), connection);

    // ACT
    const first = await opener.open(request);
    const second = await opener.open(buildWorkerRequest(otherPackage, connection));
    const databaseName = new URL(first.host.key).pathname.slice(1);

    // ASSERT
    expect(second.host).toBe(first.host);
    expect(databaseName).toMatch(/^safeql_sharing_[0-9a-f]{8}$/);
    databaseNames.push(databaseName);
    await opener.close(request);
  });

  it("should reject a migrations folder next to a plugin that finds migrations itself", async () => {
    // ARRANGE
    const { plugins } = buildDatabasePlugin({ name: "finding", source: "unused.txt" });
    const connection = { ...buildMigrationsConnection(writeMigrations({})), plugins };
    const request = buildWorkerRequest(projectDir(), connection);

    // ACT
    const failure = await new ConnectionOpener().open(request).catch((error: unknown) => error);

    // ASSERT
    expect(failure).toMatchObject({
      fatal: {
        kind: "plugin",
        message: "[finding] This plugin finds the migrations itself. Remove `migrationsDir`.",
      },
    });
  });

  function generateDatabaseName(): string {
    const name = `safeql_connections_${crypto.randomUUID().replaceAll("-", "_")}`;
    databaseNames.push(name);
    return name;
  }

  function buildDatabasePlugin({ name, source }: DatabasePluginOptions) {
    const databaseName = generateDatabaseName();

    const plugin = writePlugin({
      name,
      hooks: `buildDatabase: {
        cacheKey: () => ${JSON.stringify(source)},
        async handler({ sql }) {
          await sql.unsafe(require("node:fs").readFileSync(${JSON.stringify(source)}, "utf8"));
        },
      }`,
    });

    return {
      ...buildPluginsConnection([plugin]),
      connectionUrl: provisioner.serverUrl,
      databaseName,
    };
  }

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
    const databaseName = generateDatabaseName();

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
      `import postgres from "postgres"; export default { factory: () => ({ name: "${name}", ${hooks} }) };`,
    );

    return { package: file, config: {} };
  }

  function listSessions(databaseName: string) {
    return readRows(
      "postgres",
      `SELECT pid FROM pg_stat_activity WHERE datname = '${databaseName}'`,
    );
  }

  async function readRows(databaseName: string, query: string) {
    const sql = postgres(buildShadowDatabaseUrl(provisioner.serverUrl, databaseName));

    try {
      return [...(await sql.unsafe(query))];
    } finally {
      await sql.end();
    }
  }
});
