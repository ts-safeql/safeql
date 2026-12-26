import type { PostgresDatabaseHost } from "@ts-safeql/engine";
import { TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import dedent from "dedent";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { EntityRequest, PluginEntry } from "../workers/check-sql.messages";
import {
  buildPluginsConnection,
  buildWorkerRequest,
  useWorkerProjectDir,
} from "../workers/check-sql.worker.test-utils";
import { ConnectionOpener } from "./connections";
import { buildShadowDatabaseUrl } from "./shadow-database";

type PluginSource = Readonly<{ name: string; file?: string; hooks: string }>;

type DatabasePluginOptions = Readonly<{
  name: string;
  source: string;
  version?: string;
  filesKey?: string;
  afterBuild?: string;
}>;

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

  it("should give every opener the finished database when several build it at once", async () => {
    // ARRANGE
    const migrationsDir = writeMigrations({
      "1.sql": "CREATE TABLE member (id INT); SELECT pg_sleep(0.3);",
      "2.sql": "CREATE TABLE badge (id INT)",
    });

    const connection = buildMigrationsConnection(migrationsDir);
    const connectionUrl = `${connection.connectionUrl}?lock_timeout=50`;
    const request = buildWorkerRequest(projectDir(), { ...connection, connectionUrl });
    const openers = [1, 2, 3, 4].map(() => new ConnectionOpener());

    // ACT
    const outcomes = await Promise.all(
      openers.map((opener) => opener.run(request, ({ host }) => describeBadge(host))),
    );

    // ASSERT
    expect(outcomes).toEqual(["described", "described", "described", "described"]);
    await Promise.all(openers.map((opener) => opener.close(request)));
  });

  it("should not answer from a database that another process is still building again", async () => {
    // ARRANGE
    const migrationsDir = writeMigrations({ "1.sql": "CREATE TABLE member (id INT)" });
    const connection = buildMigrationsConnection(migrationsDir);
    const request = buildWorkerRequest(projectDir(), connection);
    const [editor, terminal] = [new ConnectionOpener(), new ConnectionOpener()];
    await editor.open(request);
    const gate = generateDatabaseName();

    writeFiles(migrationsDir, {
      "2.sql": buildWaitingMigration(gate),
      "3.sql": "CREATE TABLE badge (id INT)",
    });

    const rebuilt = terminal.open(request);
    await expect.poll(() => isWaiting(connection.databaseName), { timeout: 10_000 }).toBe(true);
    const answers: (string | undefined)[] = [];

    // ACT
    const answer = await editor.run(request, async ({ host }) => {
      answers.push(await describeBadge(host));
      await openGate(gate);
      return answers.at(-1);
    });

    // ASSERT
    expect(answers).toEqual(["error", "described"]);
    expect(answer).toBe("described");
    await rebuilt;
    await Promise.all([editor.close(request), terminal.close(request)]);
  });

  it("should finish the work of a process whose sessions another process ends", async () => {
    // ARRANGE
    const migrationsDir = writeMigrations({ "1.sql": "CREATE TABLE member (id INT)" });
    const request = buildWorkerRequest(projectDir(), buildMigrationsConnection(migrationsDir));
    const [editor, terminal] = [new ConnectionOpener(), new ConnectionOpener()];
    let runs = 0;

    // ACT
    const answer = await editor.run(request, async ({ host }) => {
      runs++;

      if (runs === 1) {
        writeFiles(migrationsDir, { "2.sql": "CREATE TABLE badge (id INT)" });
        await terminal.open(request);
        throw new Error("write CONNECTION_CLOSED");
      }

      return await describeBadge(host);
    });

    // ASSERT
    expect(answer).toBe("described");
    await Promise.all([editor.close(request), terminal.close(request)]);
  });

  it("should take over what another version of SafeQL built", async () => {
    // ARRANGE
    const migrationsDir = writeMigrations({ "1.sql": "CREATE TABLE badge (id INT)" });
    const connection = buildMigrationsConnection(migrationsDir);
    const connectionUrl = `${connection.connectionUrl}?application_name=other`;
    const request = buildWorkerRequest(projectDir(), connection);
    const otherRequest = buildWorkerRequest(projectDir(), { ...connection, connectionUrl });
    const [editor, terminal] = [new ConnectionOpener(), new ConnectionOpener()];
    await editor.open(request);
    const { isReplaced } = await terminal.open(otherRequest);

    // ACT
    const answer = await editor.run(request, ({ host }) => describeBadge(host));

    // ASSERT
    const wasReplaced = await isReplaced?.();
    expect(answer).toBe("described");
    expect(wasReplaced).toBe(false);
    await Promise.all([editor.close(request), terminal.close(otherRequest)]);
  });

  it.each([
    { hook: "migrate", buildConnection: buildMigratePlugin },
    { hook: "buildDatabase", buildConnection: buildDatabasePlugin },
  ])(
    "should not use what a $hook hook built with other options",
    async ({ hook, buildConnection }) => {
      // ARRANGE
      const [source, otherSource] = [`${hook}-badge.txt`, `${hook}-team.txt`].map((name) => {
        return path.join(projectDir(), name);
      });

      fs.writeFileSync(source, "CREATE TABLE badge (id INT)");
      fs.writeFileSync(otherSource, "CREATE TABLE team (id INT)");
      const connection = buildConnection({ name: `${hook}-badge`, source });
      const { plugins } = buildConnection({ name: `${hook}-team`, source: otherSource });
      const request = buildWorkerRequest(projectDir(), connection);
      const otherRequest = buildWorkerRequest(projectDir(), { ...connection, plugins });
      const [editor, terminal] = [new ConnectionOpener(), new ConnectionOpener()];
      await editor.open(request);

      // ACT
      const team = await terminal.run(otherRequest, ({ host }) => describeTable(host, "team"));
      const badge = await editor.run(request, ({ host }) => describeTable(host, "badge"));

      // ASSERT
      expect([team, badge]).toEqual(["described", "described"]);
      await Promise.all([editor.close(request), terminal.close(otherRequest)]);
    },
  );

  it.each([
    { setting: "user", options: (role: string) => ({ username: role, password: "secret" }) },
    { setting: "search_path", options: () => ({ search: "?search_path=badge" }) },
  ])("should build again when its connectionUrl has another $setting", async ({ options }) => {
    // ARRANGE
    const role = generateDatabaseName();
    await runOnServer(`CREATE ROLE ${role} LOGIN SUPERUSER PASSWORD 'secret'`);
    const connection = buildMigrationsConnection(writeMigrations({ "1.sql": "SELECT 1" }));
    const { href } = Object.assign(new URL(connection.connectionUrl), options(role));
    const request = buildWorkerRequest(projectDir(), connection);
    const nextRequest = buildWorkerRequest(projectDir(), { ...connection, connectionUrl: href });
    const [first, second] = [new ConnectionOpener(), new ConnectionOpener()];
    const { isReplaced } = await first.open(request);

    // ACT
    await second.open(nextRequest);

    // ASSERT
    const wasReplaced = await isReplaced?.();
    expect(wasReplaced).toBe(true);
    await Promise.all([first.close(request), second.close(nextRequest)]);
    await provisioner.removeDatabase(connection.databaseName);
    await runOnServer(`DROP ROLE ${role}`);
  });

  it("should run a migrate hook for a change that was saved while the server was down", async () => {
    // ARRANGE
    const server = await provisioner.create();
    const migrationsDir = writeMigrations({ "1.sql": "CREATE TABLE team (id INT)" });
    const source = path.join(projectDir(), migrationsDir, "1.sql");
    const { plugins } = buildMigratePlugin({ name: "restarted", source });

    const request = buildWorkerRequest(projectDir(), {
      ...buildMigrationsConnection(migrationsDir),
      connectionUrl: server.url,
      plugins,
      watchMode: true,
    });

    const opener = new ConnectionOpener();
    await opener.open(request);
    await runOnServer(`ALTER DATABASE "${server.name}" ALLOW_CONNECTIONS false`);
    fs.writeFileSync(source, "CREATE TABLE badge (id INT)");
    await expect.poll(() => readFailure(opener, request), { timeout: 10_000 }).toBeDefined();

    // ACT
    await runOnServer(`ALTER DATABASE "${server.name}" ALLOW_CONNECTIONS true`);
    const answer = await opener.run(request, ({ host }) => describeBadge(host));

    // ASSERT
    expect(answer).toBe("described");
    await opener.close(request);
    await server.remove();
  });

  it("should build again when another version stored what the plugin can't read", async () => {
    // ARRANGE
    const source = path.join(projectDir(), "versions.txt");
    fs.writeFileSync(source, "CREATE TABLE badge (id INT)");
    const connection = buildDatabasePlugin({ name: "versions", source });

    const { plugins } = buildDatabasePlugin({
      name: "versions",
      source,
      version: "2",
      filesKey: "paths",
    });

    const request = buildWorkerRequest(projectDir(), connection);
    const nextRequest = buildWorkerRequest(projectDir(), { ...connection, plugins });
    const [editor, terminal] = [new ConnectionOpener(), new ConnectionOpener()];
    await editor.open(request);
    await terminal.open(nextRequest);

    // ACT
    const answer = await editor.run(request, ({ host }) => describeBadge(host));

    // ASSERT
    expect(answer).toBe("described");
    await Promise.all([editor.close(request), terminal.close(nextRequest)]);
  });

  it("should ask for another name when two folders keep replacing one database", async () => {
    // ARRANGE
    const connection = buildMigrationsConnection(writeMigrations({ "1.sql": "SELECT 1" }));
    const otherFolder = writeMigrations({ "1.sql": "SELECT 2" });
    const request = buildWorkerRequest(projectDir(), connection);

    const otherRequest = buildWorkerRequest(projectDir(), {
      ...connection,
      migrationsDir: otherFolder,
    });

    const [first, second] = [new ConnectionOpener(), new ConnectionOpener()];

    // ACT
    const failure = await first
      .run(request, async () => {
        await second.open(otherRequest);
        await second.close(otherRequest);
      })
      .catch((error: unknown) => error);

    // ASSERT
    expect(failure).toMatchObject({
      fatal: {
        kind: "database-initialization",
        message: expect.stringContaining("Give each its own databaseName"),
      },
    });

    await first.close(request);
  });

  it("should leave the database of its connectionUrl alone when both have one name", async () => {
    // ARRANGE
    const database = await provisioner.create();
    const { name: databaseName, url: connectionUrl } = database;
    const connection = buildMigrationsConnection(writeMigrations({ "1.sql": "SELECT 1" }));
    const options = { ...connection, connectionUrl, databaseName };
    const request = buildWorkerRequest(projectDir(), options);
    const [{ pid }] = await database.sql`SELECT pg_backend_pid() AS pid`;

    // ACT
    const failure = await new ConnectionOpener().open(request).catch((error: unknown) => error);

    // ASSERT
    const [session] = await database.sql`SELECT pg_backend_pid() AS pid`;
    await database.remove();
    expect(failure).toMatchObject({ fatal: { kind: "database-initialization" } });
    expect(session.pid).toBe(pid);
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

  it("should build a plugin's database once, until a file it was built from changes", async () => {
    // ARRANGE
    const source = path.join(projectDir(), "tables.txt");
    fs.writeFileSync(source, "CREATE TABLE before_edit ()");
    const connection = buildDatabasePlugin({ name: "watched", source });
    const request = buildWorkerRequest(projectDir(), connection);
    const opener = new ConnectionOpener();
    const { host: built } = await opener.open(request);
    const { host: unchanged } = await opener.open(request);

    // ACT
    fs.writeFileSync(source, "CREATE TABLE after_the_edit ()");
    const { host: rebuilt } = await opener.open(request);

    // ASSERT
    const tables = await readRows(
      connection.databaseName,
      "SELECT relname AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace",
    );

    expect(unchanged).toBe(built);
    expect(rebuilt).not.toBe(built);
    expect(tables).toEqual([{ name: "after_the_edit" }]);
    await opener.close(request);
  });

  it("should not repeat a plugin's failed build until a file it read changes", async () => {
    // ARRANGE
    const { request, source, listBuilds } = createFailingBuild("failing");
    const opener = new ConnectionOpener();

    // ACT
    const failures = [await readFailure(opener, request), await readFailure(opener, request)];
    const buildsOfFailures = listBuilds();
    fs.writeFileSync(source, "SELECT 'fixed'");
    const fixed = await readFailure(opener, request);

    // ASSERT
    expect(failures).toEqual(["[failing] broken file", "[failing] broken file"]);
    expect(buildsOfFailures).toBe("built;");
    expect(fixed).toBeUndefined();
    await opener.close(request);
  });

  it("should repeat a plugin's failed build after a minute", async () => {
    // ARRANGE
    const { request, listBuilds } = createFailingBuild("expiring");
    const opener = new ConnectionOpener();
    await readFailure(opener, request);

    // ACT
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61_000 });
    await readFailure(opener, request);
    vi.useRealTimers();

    // ASSERT
    expect(listBuilds()).toBe("built;built;");
  });

  it("should find entities in a plugin's database that another process built", async () => {
    // ARRANGE
    const source = path.join(projectDir(), "reused.txt");
    fs.writeFileSync(source, "CREATE TABLE invoice ()");
    const connection = buildDatabasePlugin({ name: "reused", source });
    const request = buildWorkerRequest(projectDir(), connection);
    const [first, second] = [new ConnectionOpener(), new ConnectionOpener()];
    const { isReplaced } = await first.open(request);

    // ACT
    const answers = await Promise.all(
      ["invoice", "team"].map((name) => {
        const entity = { name, file: "entity.ts" };
        return second.hasEntity({ ...request, plugins: connection.plugins, entity });
      }),
    );

    // ASSERT
    const wasReplaced = await isReplaced?.();
    expect(answers).toEqual([true, false]);
    expect(wasReplaced).toBe(false);
    await Promise.all([first.close(request), second.close(request)]);
  });

  it("should build a plugin's database again when its version changes", async () => {
    // ARRANGE
    const source = path.join(projectDir(), "updated.txt");
    fs.writeFileSync(source, "CREATE TABLE team ()");
    const connection = buildDatabasePlugin({ name: "updated", source });
    const { plugins } = buildDatabasePlugin({ name: "updated", source, version: "2" });
    const request = buildWorkerRequest(projectDir(), connection);
    const nextRequest = buildWorkerRequest(projectDir(), { ...connection, plugins });
    const [first, second] = [new ConnectionOpener(), new ConnectionOpener()];
    const { isReplaced } = await first.open(request);

    // ACT
    await second.open(nextRequest);

    // ASSERT
    const wasReplaced = await isReplaced?.();
    expect(wasReplaced).toBe(true);
    await Promise.all([first.close(request), second.close(nextRequest)]);
  });

  it.each([
    { edit: "edited", change: 'fs.appendFileSync(source, ";")' },
    { edit: "removed", change: "fs.rmSync(source)" },
  ])(
    "should build a plugin's database again when a file was $edit during the build",
    async ({ edit, change }) => {
      // ARRANGE
      const source = path.join(projectDir(), `during-${edit}.txt`);
      fs.writeFileSync(source, "CREATE TABLE team ()");

      const connection = buildDatabasePlugin({
        name: `during-${edit}`,
        source,
        afterBuild: `const fs = require("node:fs"); const source = ${JSON.stringify(source)}; ${change};`,
      });

      const request = buildWorkerRequest(projectDir(), connection);
      const [first, second] = [new ConnectionOpener(), new ConnectionOpener()];
      const { isReplaced } = await first.open(request);

      // ACT
      await second.open(request).catch(() => undefined);

      // ASSERT
      const wasReplaced = await isReplaced?.();
      expect(wasReplaced).toBe(true);
      await Promise.all([first.close(request), second.close(request)]);
    },
  );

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

  it.each(["plugins", "databaseUrl"] as const)(
    "should find an entity added after it read the sources of a %s connection",
    async (kind) => {
      // ARRANGE
      const source = path.join(projectDir(), `entities-${kind}.sql`);
      fs.writeFileSync(source, "CREATE TABLE team ()");
      const built = buildDatabasePlugin({ name: `entities-${kind}`, source });

      const entityRequest = buildEntityRequest(built.plugins);
      const request = kind === "plugins" ? { ...entityRequest, connection: built } : entityRequest;
      const opener = new ConnectionOpener();

      // ACT
      const before = await opener.hasEntity(request);
      fs.writeFileSync(source, "CREATE TABLE team (); CREATE TABLE invoice ()");
      const after = await opener.hasEntity(request);
      await opener.close(request);

      // ASSERT
      expect([before, after]).toEqual([false, true]);
    },
  );

  it("should read a plugin's sources once for the entities of a databaseUrl connection", async () => {
    // ARRANGE
    const log = path.join(projectDir(), "reads.log");

    const plugin = writePlugin({
      name: "reading",
      hooks: `buildDatabase: {
        cacheKey: () => "reading",
        handler: async () => ({}),
        readSources: async () => require("node:fs").appendFileSync(${JSON.stringify(log)}, "read;"),
        listFiles: () => [],
        hasEntity: () => true,
      }`,
    });

    const request = buildEntityRequest([plugin]);
    const opener = new ConnectionOpener();

    // ACT
    const answers = [await opener.hasEntity(request), await opener.hasEntity(request)];

    // ASSERT
    const reads = fs.readFileSync(log, "utf8");
    expect(answers).toEqual([true, true]);
    expect(reads).toBe("read;");
  });

  it("should find no entity on a databaseUrl connection when readSources is missing", async () => {
    // ARRANGE
    const plugin = writePlugin({
      name: "unreadable",
      hooks: `buildDatabase: {
        cacheKey: () => "unreadable",
        handler: async () => ({}),
        listFiles: () => [],
        hasEntity: () => true,
      }`,
    });

    // ACT
    const answer = await new ConnectionOpener().hasEntity(buildEntityRequest([plugin]));

    // ASSERT
    expect(answer).toBe(false);
  });

  it("should keep the entities of two plugins with the same cache key apart", async () => {
    // ARRANGE
    const billing = writeEntityPlugin({ name: "billing", entity: "invoice" });
    const catalog = writeEntityPlugin({ name: "catalog", entity: "team" });
    const opener = new ConnectionOpener();

    // ACT
    const answers = [
      await opener.hasEntity(buildEntityRequest([billing])),
      await opener.hasEntity(buildEntityRequest([catalog])),
    ];

    // ASSERT
    expect(answers).toEqual([true, false]);
  });

  it("should find an entity when another plugin opens the connection", async () => {
    // ARRANGE
    const connecting = writePlugin({
      name: "connecting",
      hooks: `createConnection: { cacheKey: "connecting", handler: async () => postgres() }`,
    });

    const plugins = [connecting, writeEntityPlugin({ name: "listing", entity: "invoice" })];
    const request = { ...buildEntityRequest(plugins), connection: buildPluginsConnection(plugins) };

    // ACT
    const answer = await new ConnectionOpener().hasEntity(request);

    // ASSERT
    expect(answer).toBe(true);
  });

  function writeEntityPlugin({ name, entity }: Readonly<{ name: string; entity: string }>) {
    return writePlugin({
      name,
      hooks: `buildDatabase: {
        cacheKey: () => "entities",
        handler: async () => ({}),
        readSources: async () => ({}),
        listFiles: () => [],
        hasEntity: (_, { name }) => name === "${entity}",
      }`,
    });
  }

  function buildEntityRequest(plugins: readonly PluginEntry[]): EntityRequest {
    return {
      projectDir: projectDir(),
      connection: { kind: "databaseUrl", databaseUrl: "postgres://localhost:1/unused" },
      plugins,
      keepAlive: true,
      entity: { name: "invoice", file: "invoice.ts" },
    };
  }

  function generateDatabaseName(): string {
    const name = `safeql_connections_${crypto.randomUUID().replaceAll("-", "_")}`;
    databaseNames.push(name);
    return name;
  }

  function buildDatabasePlugin(options: DatabasePluginOptions) {
    const { name, source, version = "1", filesKey = "files", afterBuild = "" } = options;
    const databaseName = generateDatabaseName();

    const plugin = writePlugin({
      name,
      file: `${name}-${version}`,
      hooks: `buildDatabase: {
        version: ${JSON.stringify(version)},
        cacheKey: () => ${JSON.stringify(source)},
        async handler({ sql }) {
          const sources = await this.readSources();
          await sql.unsafe(sources.text);
          ${afterBuild}
          return sources;
        },
        async readSources() {
          const files = [${JSON.stringify(source)}];
          return { ${filesKey}: files, text: require("node:fs").readFileSync(files[0], "utf8") };
        },
        listFiles: ({ ${filesKey}: files }) => [...files],
        hasEntity: ({ text }, { name }) => text.includes(name),
      }`,
    });

    return {
      ...buildPluginsConnection([plugin]),
      connectionUrl: provisioner.serverUrl,
      databaseName,
      watchMode: true,
    };
  }

  function createFailingBuild(name: string) {
    const source = path.join(projectDir(), `${name}.txt`);
    const log = path.join(projectDir(), `${name}.log`);
    fs.writeFileSync(source, "SELECT 'broken'");

    const connection = buildDatabasePlugin({
      name,
      source,
      afterBuild: dedent`
        require("node:fs").appendFileSync(${JSON.stringify(log)}, "built;");
        if (sources.text.includes("broken")) {
          throw Object.assign(new Error("broken file"), { sources });
        }
      `,
    });

    const request = buildWorkerRequest(projectDir(), connection);
    return { request, source, listBuilds: () => fs.readFileSync(log, "utf8") };
  }

  function readFailure(
    opener: ConnectionOpener,
    request: ReturnType<typeof createFailingBuild>["request"],
  ): Promise<string | undefined> {
    return opener.open(request).then(
      () => undefined,
      (error: Error) => error.message,
    );
  }

  function buildMigratePlugin({ name, source }: DatabasePluginOptions) {
    const plugin = writePlugin({
      name,
      hooks: `migrate: async ({ sql }) => {
        await sql.unsafe(require("node:fs").readFileSync(${JSON.stringify(source)}, "utf8"));
      }`,
    });

    return { ...buildMigrationsConnection("."), plugins: [plugin] };
  }

  function writeMigrations(files: Record<string, string>): string {
    const migrationsDir = `migrations-${crypto.randomUUID()}`;
    fs.mkdirSync(path.join(projectDir(), migrationsDir));
    writeFiles(migrationsDir, files);
    return migrationsDir;
  }

  function writeFiles(folder: string, files: Record<string, string>) {
    for (const [name, text] of Object.entries(files)) {
      fs.writeFileSync(path.join(projectDir(), folder, name), text);
    }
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

  function writePlugin({ name, file = name, hooks }: PluginSource) {
    const packageFile = path.join(projectDir(), `${file}.ts`);

    fs.writeFileSync(
      packageFile,
      `import postgres from "postgres"; export default { factory: () => ({ name: "${name}", ${hooks} }) };`,
    );

    return { package: packageFile, config: {} };
  }

  async function describeBadge(host: PostgresDatabaseHost): Promise<string | undefined> {
    return await describeTable(host, "badge");
  }

  async function describeTable(host: PostgresDatabaseHost, table: string) {
    const replies = await host.resolveRequests([{ id: table, sql: `SELECT id FROM ${table}` }]);
    return replies.get(table)?.kind;
  }

  function buildWaitingMigration(gate: string): string {
    return dedent`
      DO $$ BEGIN
        WHILE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${gate}') LOOP
          PERFORM pg_sleep(0.05);
        END LOOP;
      END $$
    `;
  }

  async function openGate(gate: string) {
    await runOnServer(`CREATE DATABASE ${gate}`).catch(() => undefined);
  }

  async function runOnServer(statement: string) {
    await readRows("postgres", statement);
  }

  async function isWaiting(databaseName: string): Promise<boolean> {
    const sessions = await readRows(
      "postgres",
      `SELECT FROM pg_stat_activity WHERE datname = '${databaseName}' AND query LIKE 'DO %'`,
    );

    return sessions.length > 0;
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
