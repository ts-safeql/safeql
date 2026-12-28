import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  ResultCache,
  connectDatabaseHost,
  createEngine,
  runBatch,
  type RunBatchParams,
  type Engine,
  type HostReplies,
  type HostRequest,
  type QueryAnalysis,
  type QueryUnit,
  type UnitOutcome,
} from "../src/index";
import { useBenchDatabase } from "../src/host/testing/harness";
import { parser } from "../src/core/testing/engine";
import {
  OID,
  OPTIONS,
  RENDER_OPTIONS,
  SNAPSHOT,
  buildDescribedReply,
  buildDescribeRequest,
} from "../src/core/testing/catalog-fixture";

const database = useBenchDatabase();

describe("runBatch", () => {
  it("should skip the engine and the host for a unit an earlier batch finished", async () => {
    // ARRANGE
    const cache = new ResultCache();
    const { host, calls } = createRecordingHost();
    const { engine, analyzed } = createRecordingEngine();
    const batch = buildUnits(["select 0", "select 1"]);
    await run({ engine, host, batch, cache });
    calls.length = 0;
    analyzed.length = 0;

    // ACT
    const outcomes = await run({ engine, host, batch, cache });
    const ids = outcomes.map((outcome) => outcome.id);

    // ASSERT
    expect(calls).toEqual([]);
    expect(analyzed).toEqual([]);
    expect(ids).toEqual(["q0", "q1"]);
  });

  it("should send every unit's describes to the host in one call, once per statement", async () => {
    // ARRANGE
    const { host, calls } = createRecordingHost();
    const engine = createEngine({ parse: () => ({ ok: true, tree: {} }) });
    const batch = buildUnits(["select 0", "select 1", "select 0"]);

    // ACT
    const outcomes = await run({ engine, host, batch });
    const requestIds = calls.map((requests) => requests.map((request) => request.id));
    const ids = outcomes.map((outcome) => outcome.id);

    // ASSERT
    expect(requestIds).toEqual([["main:select 0", "main:select 1"]]);
    expect(ids).toEqual(["q0", "q1", "q2"]);
  });

  it("should check a query again after its describe failed for a moment", async () => {
    // ARRANGE
    const error = { message: "canceling statement", code: "55P03", position: null, hint: null };
    const { host } = createRecordingHost();
    const engine = createEngine({ parse: () => ({ ok: true, tree: {} }) });
    const cache = new ResultCache();
    const batch = buildUnits(["select 0"]);

    const failingHost = {
      ...host,
      resolveRequests: async ([{ id }]: readonly HostRequest[]): Promise<HostReplies> => {
        return new Map([[id, { kind: "error", error, isTransient: true }]]);
      },
    };

    // ACT
    const failed = await run({ engine, host: failingHost, batch, cache });
    const checked = await run({ engine, host, batch, cache });

    // ASSERT
    expect(failed).toMatchObject([{ kind: "diagnostics" }]);
    expect(checked).toMatchObject([{ kind: "ok" }]);
  });

  it("should check a query again after checking its values failed for a moment", async () => {
    // ARRANGE
    const error = { message: "canceling statement", code: "55P03", position: null, hint: null };
    const { host } = createRecordingHost();
    const cache = new ResultCache();
    const values = { oneOf: ["1", "2"], isList: false };
    const params = [{ index: 1, nullable: "no", values } as const];
    const batch = [{ id: "q0", sql: "SELECT $1 + 1", params, sourcemaps: [] }];
    const described = { kind: "described", params: [OID.int4], columns: null } as const;
    const failed = { kind: "error", error, isTransient: true } as const;

    const failingHost = {
      ...host,
      resolveRequests: async ([{ id }]: readonly HostRequest[]): Promise<HostReplies> => {
        return new Map([[id, id.startsWith("main:") ? described : failed]]);
      },
    };

    // ACT
    const first = await run({ engine: createEngine(parser), host: failingHost, batch, cache });
    const second = await run({ engine: createEngine(parser), host, batch, cache });

    // ASSERT
    expect(first).toMatchObject([{ kind: "diagnostics" }]);
    expect(second).toMatchObject([{ kind: "ok" }]);
  });

  it("should parse each unit it analyzes once", async () => {
    // ARRANGE
    const { host } = createRecordingHost();
    const parsed: string[] = [];

    const engine = createEngine({
      parse(sql) {
        parsed.push(sql);
        return { ok: true, tree: {} };
      },
    });

    // ACT
    await run({ engine, host, batch: buildUnits(["select 0", "select 1"]) });

    // ASSERT
    expect(parsed).toEqual(["select 0", "select 1"]);
  });

  it("should fail only the query that is too deep to analyze", async () => {
    // ARRANGE
    const { host } = createRecordingHost();
    const engine = createEngine(parser);
    const batch = buildUnits(["SELECT 1", `SELECT ${buildNestedCase(600)}`]);

    // ACT
    const [normal, deep] = await run({ engine, host, batch });

    // ASSERT
    expect(normal.kind).toBe("ok");
    expect(deep).toEqual(buildFailedOutcome("q1", TOO_DEEP));
  });

  it("should fail only the query that is too deep to read after parsing", async () => {
    // ARRANGE
    const { host } = createRecordingHost();
    const engine = createEngine(parser);
    const batch = buildUnits([`SELECT ${buildNestedObject(1200)}`, "SELECT 1"]);

    // ACT
    const [deep, normal] = await run({ engine, host, batch });

    // ASSERT
    expect(deep).toEqual(buildFailedOutcome("q0", TOO_DEEP));
    expect(normal.kind).toBe("ok");
  });

  it("should say what was thrown when a query cannot be analyzed", async () => {
    // ARRANGE
    const { host } = createRecordingHost();
    const { engine } = createRecordingEngine({ failing: "select 0" });

    // ACT
    const [failed, normal] = await run({
      engine,
      host,
      batch: buildUnits(["select 0", "select 1"]),
    });

    // ASSERT
    expect(failed).toEqual(
      buildFailedOutcome("q0", "SafeQL could not analyze this query: unexpected node"),
    );

    expect(normal.kind).toBe("ok");
  });

  it("should analyze a failed query again in a later batch", async () => {
    // ARRANGE
    const cache = new ResultCache();
    const { host } = createRecordingHost();
    const { engine, analyzed } = createRecordingEngine({ failing: "select 0" });
    const batch = buildUnits(["select 0"]);
    await run({ engine, host, batch, cache });

    // ACT
    await run({ engine, host, batch, cache });

    // ASSERT
    expect(analyzed).toEqual(["q0", "q0"]);
  });

  it("should fail the whole batch when the host fails", async () => {
    // ARRANGE
    const { host } = createRecordingHost();
    const { engine } = createRecordingEngine();

    host.resolveRequests = async () => {
      throw new Error("connection lost");
    };

    // ACT
    const outcomes = run({ engine, host, batch: buildUnits(["select 0"]) });

    // ASSERT
    await expect(outcomes).rejects.toThrow("connection lost");
  });

  it("should read the definition of a system view once, and only when a query needs it", async () => {
    // ARRANGE
    const host = connectDatabaseHost({ databaseUrl: database().databaseUrl });
    onTestFinished(() => host.close());
    const read = vi.spyOn(host, "readSystemViews");
    const engine = createEngine(parser);

    const batches = [
      ["SELECT id FROM team"],
      ["SELECT indexname FROM pg_indexes", "SELECT tablename FROM pg_indexes"],
      ["SELECT indexname, tablename FROM pg_indexes"],
    ];

    // ACT
    const readsPerBatch: number[] = [];

    for (const texts of batches) {
      read.mockClear();
      await run({ engine, host, batch: buildUnits(texts) });
      readsPerBatch.push(read.mock.calls.length);
    }

    // ASSERT
    expect(readsPerBatch).toEqual([0, 1, 0]);
  });

  it("should analyze a query again after the read of a system view failed", async () => {
    // ARRANGE
    const host = connectDatabaseHost({ databaseUrl: database().databaseUrl });
    onTestFinished(() => host.close());
    const lost = new Error("connection lost");
    vi.spyOn(host, "readSystemViews").mockRejectedValueOnce(lost);
    const cache = new ResultCache();
    const engine = createEngine(parser);
    const batch = buildUnits(["SELECT indexname FROM pg_indexes"]);
    await expect(run({ engine, host, batch, cache })).rejects.toBe(lost);

    // ACT
    const [outcome] = await run({ engine, host, batch, cache });

    // ASSERT
    expect(outcome).toMatchObject({
      kind: "ok",
      analysis: { columns: [{ name: "indexname", nullability: { kind: "nonnull" } }] },
    });
  });
});

const TOO_DEEP = "This query is nested too deeply for SafeQL to analyze";

function buildFailedOutcome(id: string, message: string): UnitOutcome {
  const diagnostics = [{ code: "internal", message, position: null, hint: null }] as const;
  return { id, kind: "diagnostics", diagnostics };
}

function buildNestedCase(depth: number): string {
  return Array.from({ length: depth }).reduce<string>(
    (inner) => `CASE WHEN true THEN ${inner} ELSE 0 END`,
    "1",
  );
}

function buildNestedObject(depth: number): string {
  return Array.from({ length: depth }).reduce<string>(
    (inner) => `json_build_object('next', ${inner})`,
    "1",
  );
}

function buildUnits(texts: readonly string[]): QueryUnit[] {
  return texts.map((sql, index) => ({ id: `q${index}`, sql, params: [], sourcemaps: [] }));
}

function buildAnalysis(): QueryAnalysis {
  return {
    kind: "select",
    columns: [],
    params: [],
    calls: [],
    diagnostics: [],
    unreadViews: [],
  };
}

function createRecordingHost() {
  const calls: HostRequest[][] = [];

  const host: RunBatchParams["host"] = {
    getSnapshot: async () => SNAPSHOT,
    readSystemViews: async () => {},
    async resolveRequests(requests) {
      calls.push([...requests]);
      return new Map(requests.map((request) => [request.id, buildDescribedReply()]));
    },
  };

  return { host, calls };
}

interface RecordingEngineOptions {
  readonly failing: string;
}

function createRecordingEngine(options?: RecordingEngineOptions) {
  const analyzed: string[] = [];

  const engine: Engine = {
    parseUnit: (unit) => ({
      unit,
      parsed: { ok: true, tree: {} },
      describes: [buildDescribeRequest(`main:${unit.sql}`, unit.sql)],
    }),
    listFollowUps: () => [],
    resolveAnalysis({ parsedUnit }) {
      analyzed.push(parsedUnit.unit.id);

      if (parsedUnit.unit.sql === options?.failing) {
        throw new Error("unexpected node");
      }

      return buildAnalysis();
    },
  };

  return { engine, analyzed };
}

interface RunOptions {
  readonly engine: Engine;
  readonly host: RunBatchParams["host"];
  readonly batch: QueryUnit[];
  readonly cache?: ResultCache;
}

function run({ engine, host, batch, cache = new ResultCache() }: RunOptions) {
  return runBatch({
    engine,
    host,
    cache,
    units: batch,
    options: OPTIONS,
    renderOptions: RENDER_OPTIONS,
  });
}
