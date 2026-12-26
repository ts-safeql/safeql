import { randomUUID } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildShadowDatabaseUrl } from "../utils/shadow-database";
import { handleRequests } from "./check-sql.worker";
import {
  buildPluginsConnection,
  buildWorkerRequest,
  useWorkerProjectDir,
} from "./check-sql.worker.test-utils";
import postgres from "postgres";
import { setupCheckSqlRuleTester } from "../rules/check-sql/check-sql.test-utils";

describe("check-sql worker", () => {
  const projectDir = useWorkerProjectDir();

  it("should name the plugin whose connection fails before the worker connects", async () => {
    // ARRANGE
    const failingPluginPath = path.join(projectDir(), "failing-connection-plugin.ts");

    fs.writeFileSync(
      failingPluginPath,
      String.raw`
export default {
  factory() {
    return {
      name: "safeql-worker-failing-connection",
      createConnection: {
        cacheKey: "safeql-worker-failing-connection",
        async handler() {
          throw new Error("token expired");
        },
      },
    };
  },
};
`,
    );

    const plugins = [{ package: failingPluginPath, config: {} }];

    // ACT
    const [response] = await handleRequests([
      buildWorkerRequest(projectDir(), buildPluginsConnection(plugins)),
    ]);

    // ASSERT
    expect(response).toMatchObject({
      kind: "fatal",
      error: {
        kind: "plugin",
        plugin: "safeql-worker-failing-connection",
        message: "[safeql-worker-failing-connection] token expired",
      },
    });
  });

  it("should name plugin-resolution when no loaded plugin has a createConnection hook", async () => {
    // ARRANGE
    const hooklessPluginPath = path.join(projectDir(), "hookless-plugin.ts");

    fs.writeFileSync(
      hooklessPluginPath,
      String.raw`
export default {
  factory() {
    return { name: "safeql-worker-hookless" };
  },
};
`,
    );

    const plugins = [{ package: hooklessPluginPath, config: {} }];

    // ACT
    const [response] = await handleRequests([
      buildWorkerRequest(projectDir(), buildPluginsConnection(plugins)),
    ]);

    // ASSERT
    expect(response).toMatchObject({
      kind: "fatal",
      error: {
        kind: "plugin",
        plugin: "plugin-resolution",
        message:
          "[plugin-resolution] This connection has no database. Set `databaseUrl` or `migrationsDir`, or the option of your plugin that creates one.",
      },
    });
  });

  it("should name the refused connection when the migrations server is unreachable", async () => {
    // ARRANGE
    const port = await findClosedPort();

    const connection = {
      kind: "migrations",
      migrationsDir: ".",
      connectionUrl: `postgres://postgres:postgres@localhost:${port}/postgres`,
      databaseName: "safeql_worker_unreachable_server",
      watchMode: false,
      plugins: [],
    } as const;

    // ACT
    const [response] = await handleRequests([buildWorkerRequest(projectDir(), connection)]);

    // ASSERT
    expect(response).toMatchObject({
      kind: "fatal",
      error: { kind: "database-initialization", message: expect.stringContaining("ECONNREFUSED") },
    });
  });

  async function findClosedPort(): Promise<number> {
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    await new Promise((resolve) => server.close(resolve));

    if (address === null || typeof address === "string") {
      throw new Error("expected a TCP address");
    }

    return address.port;
  }
});

const { databaseUrl } = setupCheckSqlRuleTester();

describe("check-sql worker", () => {
  const projectDir = useWorkerProjectDir();

  it("should describe over a plugin connection without calling rule-only hooks", async () => {
    // ARRANGE
    const pluginPath = path.resolve(__dirname, "../rules/ts-fixture/rule-only-hook-plugin.ts");
    const plugins = [{ package: pluginPath, config: { databaseUrl } }];

    // ACT
    const [response] = await handleRequests([
      buildWorkerRequest(projectDir(), buildPluginsConnection(plugins)),
    ]);

    // ASSERT
    expect(response).toMatchObject({
      kind: "outcomes",
      outcomes: [{ kind: "ok", output: { kind: "object" } }],
    });
  });

  it("should return a plugin that fails to load during migrations as a fatal error", async () => {
    // ARRANGE
    const databaseName = buildDatabaseName();

    const connection = {
      kind: "migrations",
      migrationsDir: ".",
      connectionUrl: databaseUrl,
      databaseName,
      watchMode: false,
      plugins: [{ package: path.join(projectDir(), "missing-plugin.ts"), config: {} }],
    } as const;

    // ACT
    const [response] = await handleRequests([buildWorkerRequest(projectDir(), connection)]);

    // ASSERT
    expect(response).toMatchObject({
      kind: "fatal",
      error: { kind: "plugin", message: expect.stringContaining("missing-plugin.ts") },
    });
  });

  it("should share one migrations database between connections with different plugins", async () => {
    // ARRANGE
    const databaseName = buildDatabaseName();
    const migratePluginPath = path.join(projectDir(), "table-migrate-plugin.ts");

    fs.writeFileSync(
      migratePluginPath,
      String.raw`
export default {
  factory(config: { table: string }) {
    return {
      name: "safeql-worker-table-migrate",
      async migrate({ sql }: { sql: { unsafe(query: string): Promise<unknown> } }) {
        await sql.unsafe("CREATE TABLE " + config.table + " (id int)");
      },
    };
  },
};
`,
    );

    const buildConnection = (table: string) => {
      return {
        kind: "migrations",
        migrationsDir: ".",
        connectionUrl: databaseUrl,
        databaseName,
        watchMode: false,
        plugins: [{ package: migratePluginPath, config: { table } }],
      } as const;
    };

    const units = [{ id: "0", sql: "SELECT id FROM first_table", params: [], sourcemaps: [] }];

    // ACT
    const [first] = await handleRequests([
      {
        ...buildWorkerRequest(projectDir(), buildConnection("first_table")),
        keepAlive: true,
        units,
      },
    ]);

    const [second] = await handleRequests([
      { ...buildWorkerRequest(projectDir(), buildConnection("second_table")), units },
    ]);

    const admin = postgres(databaseUrl, { onnotice: () => {} });
    await admin.unsafe(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`);
    await admin.end();

    // ASSERT
    expect(first).toMatchObject({ kind: "outcomes", outcomes: [{ kind: "ok" }] });
    expect(second).toMatchObject({ kind: "outcomes", outcomes: [{ kind: "ok" }] });
  });

  it("should not check a migrations database's catalog again on a cached re-lint", async () => {
    // ARRANGE
    const databaseName = buildDatabaseName();
    const migrationsDir = "trusted-migrations";
    fs.mkdirSync(path.join(projectDir(), migrationsDir));

    fs.writeFileSync(
      path.join(projectDir(), migrationsDir, "1.sql"),
      "CREATE TABLE trusted_profile (bio text NOT NULL)",
    );

    const connection = {
      kind: "migrations",
      migrationsDir,
      connectionUrl: databaseUrl,
      databaseName,
      watchMode: false,
      plugins: [],
    } as const;

    const units = [{ id: "0", sql: "SELECT bio FROM trusted_profile", params: [], sourcemaps: [] }];
    const request = { ...buildWorkerRequest(projectDir(), connection), units };
    await handleRequests([{ ...request, keepAlive: true }]);

    const admin = postgres(databaseUrl, { onnotice: () => {} });
    const migrated = postgres(buildShadowDatabaseUrl(databaseUrl, databaseName));
    await migrated.unsafe("ALTER TABLE trusted_profile ALTER COLUMN bio DROP NOT NULL");
    await migrated.end();

    // ACT
    const [response] = await handleRequests([request]);

    await admin.unsafe(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`);
    await admin.end();

    // ASSERT
    expect(response).toMatchObject({
      kind: "outcomes",
      outcomes: [{ kind: "ok", output: { value: [["bio", { kind: "type", value: "string" }]] } }],
    });
  });
});

function buildDatabaseName() {
  return `safeql_worker_${randomUUID().replaceAll("-", "")}`;
}
