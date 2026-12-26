import { TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import postgres from "postgres";
import { describe, expect, it, onTestFinished } from "vitest";
import { buildDescribeRequest } from "../src/core/testing/catalog-fixture";
import { connectDatabaseHost, PostgresDatabaseHost, type HostReply } from "../src/index";
import { countStatements, runThroughProxy, useBenchDatabase } from "../src/host/testing/harness";

const database = useBenchDatabase();

describe("reply", () => {
  it("should describe each distinct statement once per batch", async () => {
    // ARRANGE
    const requests = [
      buildDescribeRequest("a", "SELECT id FROM team"),
      buildDescribeRequest("b", "SELECT id FROM team"),
      buildDescribeRequest("c", "SELECT name FROM team"),
    ];

    // ACT
    const { result: replies, stats } = await runThroughProxy({
      database: database(),
      run: (host) => host.resolveRequests(requests),
    });

    // ASSERT
    expect(countStatements(stats)).toBe(2);
    expect([...replies.keys()]).toEqual(["a", "b", "c"]);
    expect(replies.get("a")).toEqual(replies.get("b"));
  });

  it("should reuse the session's reply to a repeated request", async () => {
    // ARRANGE
    const request = buildDescribeRequest("a", "SELECT id FROM team");

    // ACT
    const { stats } = await runThroughProxy({
      database: database(),
      run: async (host) => {
        await host.resolveRequests([request]);
        await host.resolveRequests([request]);
      },
    });

    // ASSERT
    expect(countStatements(stats)).toBe(1);
  });

  it("should describe a request again once 5000 newer replies took its place", async () => {
    // ARRANGE
    const request = buildDescribeRequest("first", "SELECT id FROM team");

    const newer = Array.from({ length: 5000 }, (_, index) => {
      return buildDescribeRequest(`newer-${index}`, "SELECT name FROM team");
    });

    // ACT
    const { stats } = await runThroughProxy({
      database: database(),
      run: async (host) => {
        await host.resolveRequests([request]);
        await host.resolveRequests(newer);
        await host.resolveRequests([request]);
      },
    });

    // ASSERT
    expect(countStatements(stats)).toBe(3);
  });

  it("should fail only the statement a lock timeout stopped, until the next describe", async () => {
    // ARRANGE
    const requests = [
      buildDescribeRequest("locked", "SELECT id FROM team"),
      buildDescribeRequest("free", "SELECT 1 AS one"),
    ];

    const host = connectDatabaseHost({
      databaseUrl: `${database().databaseUrl}?lock_timeout=5`,
    });

    // ACT
    const timedOut = await database().sql.begin(async (transaction) => {
      await transaction.unsafe("LOCK TABLE team IN ACCESS EXCLUSIVE MODE");
      return host.resolveRequests(requests);
    });

    const replies = await host.resolveRequests(requests);
    await host.close();

    // ASSERT
    expect(timedOut.get("locked")).toMatchObject({ kind: "error", error: { code: "55P03" } });
    expect(listColumnNames(timedOut.get("free"))).toEqual(["one"]);
    expect(listColumnNames(replies.get("locked"))).toEqual(["id"]);
  });

  it("should reject when the database refuses a new connection", async () => {
    // ARRANGE
    const provisioner = new TestDatabaseProvisioner();
    const dropped = await provisioner.create();
    const server = postgres(provisioner.serverUrl);
    const host = connectDatabaseHost({ databaseUrl: dropped.url });
    await host.resolveRequests([buildDescribeRequest("first", "SELECT 1 AS one")]);
    const databaseName = new URL(dropped.url).pathname.slice(1);
    await server.unsafe(`ALTER DATABASE "${databaseName}" ALLOW_CONNECTIONS false`);

    // ACT
    const replies = host.resolveRequests([
      buildDescribeRequest("second", "SELECT 2 AS two"),
      buildDescribeRequest("third", "SELECT 3 AS three"),
    ]);

    // ASSERT
    await expect(replies).rejects.toThrow("is not currently accepting connections");
    await host.close();
    await server.end();
    await dropped.remove();
  });

  it("should stop a statement that outlasts the five minutes a lint waits for", async () => {
    // ARRANGE
    const sql = postgres(database().databaseUrl, { prepare: false });
    const host = new PostgresDatabaseHost({ key: "bounded", sql });

    // ACT
    const settings = await sql`SHOW statement_timeout`;
    await host.close();

    // ASSERT
    expect(settings).toMatchObject([{ statement_timeout: "5min" }]);
  });

  it("should describe a repeated request again once the snapshot reloads", async () => {
    // ARRANGE
    await database().sql.unsafe("CREATE TABLE reply_profile (id int)");
    const request = buildDescribeRequest("a", "SELECT * FROM reply_profile");
    const host = connectDatabaseHost({ databaseUrl: database().databaseUrl });
    await host.getSnapshot();
    const before = await host.resolveRequests([request]);

    // ACT
    await database().sql.unsafe("ALTER TABLE reply_profile ADD COLUMN bio text");
    await host.getSnapshot();
    const after = await host.resolveRequests([request]);
    await host.close();

    // ASSERT
    expect(listColumnNames(before.get("a"))).toEqual(["id"]);
    expect(listColumnNames(after.get("a"))).toEqual(["id", "bio"]);
  });

  it.each([
    { source: "the database", setting: "", alter: "SET statement_timeout = 5" },
    { source: "the URL", setting: "?statement_timeout=5", alter: "SET search_path = public" },
    {
      source: "the URL's options",
      setting: "?options=-c%20statement_timeout%3D5",
      alter: "SET search_path = public",
    },
  ])(
    "should keep each describe's reply under a short statement_timeout from $source",
    async ({ setting, alter }) => {
      // ARRANGE
      const databaseName = new URL(database().databaseUrl).pathname.slice(1);
      await database().sql.unsafe(`ALTER DATABASE "${databaseName}" ${alter}`);

      const host = connectDatabaseHost({
        databaseUrl: `${database().databaseUrl}${setting}`,
        poolSize: 1,
      });

      const stall = startEventLoopStalls(25);

      // ACT
      const replies = await host
        .resolveRequests([
          buildDescribeRequest("team", "SELECT id FROM team"),
          buildDescribeRequest("member", "SELECT first_name, last_name FROM member"),
          buildDescribeRequest("pair", "SELECT 1 AS a, 'x'::text AS b"),
        ])
        .finally(stall.stop);

      await host.close();
      await database().sql.unsafe(`ALTER DATABASE "${databaseName}" RESET ALL`);

      // ASSERT
      expect(listColumnNames(replies.get("team"))).toEqual(["id"]);
      expect(listColumnNames(replies.get("member"))).toEqual(["first_name", "last_name"]);
      expect(listColumnNames(replies.get("pair"))).toEqual(["a", "b"]);
    },
  );
});

describe("snapshot", () => {
  it("should reuse the loaded snapshot until the catalog changes", async () => {
    // ARRANGE
    await database().sql.unsafe("CREATE TABLE snapshot_profile (id int)");
    const host = connectDatabaseHost({ databaseUrl: database().databaseUrl });
    const before = await host.getSnapshot();

    // ACT
    const cached = await host.getSnapshot();
    await database().sql.unsafe("ALTER TABLE snapshot_profile ADD COLUMN bio text");
    const reloaded = await host.getSnapshot();
    await host.close();

    // ASSERT
    expect(cached).toBe(before);
    expect(reloaded.fingerprint).not.toBe(before.fingerprint);
  });

  it("should keep the snapshot it checked while another call's reload fails", async () => {
    // ARRANGE
    const sql = postgres(database().databaseUrl, { prepare: false });
    onTestFinished(() => sql.end());
    const host = new PostgresDatabaseHost({ key: "shared", sql });
    const loaded = await host.getSnapshot();

    const readStatement = sql.unsafe.bind(sql);
    const reloadFailed = Promise.withResolvers<void>();
    const lost = new Error("connection lost");

    const stubs = [
      (text: string) => reloadFailed.promise.then(() => readStatement(text)),
      () => Promise.resolve([{ checksum: "changed" }]),
      () => ({ simple: () => Promise.reject(lost) }),
    ];

    Object.assign(sql, { unsafe: (text: string) => stubs.shift()?.(text) });

    // ACT
    const checked = host.getSnapshot();
    const failing = host.getSnapshot();
    await expect(failing).rejects.toBe(lost);
    reloadFailed.resolve();
    const kept = await checked;

    // ASSERT
    expect(kept).toBe(loaded);
  });
});

describe("PostgresDatabaseHost", () => {
  it("should refuse a connection that prepares statements", async () => {
    // ARRANGE
    const sql = postgres(database().databaseUrl);

    // ACT
    const create = () => new PostgresDatabaseHost({ key: "prepared", sql });

    // ASSERT
    expect(create).toThrow(/prepare: false/);
    await sql.end();
  });
});

function listColumnNames(reply: HostReply | undefined) {
  return reply?.kind === "described" ? reply.columns?.map((column) => column.name) : reply;
}

function startEventLoopStalls(ms: number) {
  let running = true;

  const blockEventLoop = () => {
    if (!running) {
      return;
    }

    const until = Date.now() + ms;
    while (Date.now() < until);
    setImmediate(blockEventLoop);
  };

  setImmediate(blockEventLoop);
  return { stop: () => (running = false) };
}
