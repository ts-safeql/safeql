import { createRequire } from "node:module";
import postgres from "postgres";
import { describe, expect, it } from "vitest";
import { PostgresDatabaseHost } from "../src/index";
import { buildDescribeRequests } from "../src/core/testing/catalog-fixture";
import { loadBenchQueries, runThroughProxy, useBenchDatabase } from "../src/host/testing/harness";

const database = useBenchDatabase();

describe("PostgresDatabaseHost describes", () => {
  it("should return parameter and column types with their origin", async () => {
    // ARRANGE
    const sql = postgres(database().databaseUrl, { prepare: false, fetch_types: false });
    const host = new PostgresDatabaseHost({ key: "describe-origin", sql });

    const requests = buildDescribeRequests(
      ["SELECT id, first_name FROM member WHERE id = $1"],
      "a",
    );

    // ACT
    const replies = await host.resolveRequests(requests);

    const [{ tableOid }] = await sql<
      { tableOid: number }[]
    >`SELECT 'member'::regclass::oid AS "tableOid"`;

    await host.close();
    const reply = replies.get("a:0");

    // ASSERT
    expect(reply).toEqual({
      kind: "described",
      params: [23],
      columns: [
        { name: "id", typeOid: 23, tableOid, columnNumber: 1 },
        { name: "first_name", typeOid: 25, tableOid, columnNumber: 2 },
      ],
    });
  });

  it("should reply to statements without a row description with null columns", async () => {
    // ARRANGE
    const sql = postgres(database().databaseUrl, { prepare: false, fetch_types: false });
    const host = new PostgresDatabaseHost({ key: "describe-no-rows", sql });
    const requests = buildDescribeRequests(["INSERT INTO team (name) VALUES ($1)"], "a");

    // ACT
    const replies = await host.resolveRequests(requests);

    await host.close();
    const reply = replies.get("a:0");

    // ASSERT
    expect(reply).toEqual({ kind: "described", params: [25], columns: null });
  });

  it("should reply to an invalid statement with its error and keep the others", async () => {
    // ARRANGE
    const sql = postgres(database().databaseUrl, { prepare: false, fetch_types: false });
    const host = new PostgresDatabaseHost({ key: "describe-error", sql });
    const texts = ["SELECT missing_column FROM member", "SELECT 1 AS one"];

    // ACT
    const replies = await host.resolveRequests(buildDescribeRequests(texts, "a"));

    await host.close();

    // ASSERT
    expect([...replies.values()]).toEqual([
      {
        kind: "error",
        error: {
          message: 'column "missing_column" does not exist',
          code: "42703",
          position: 8,
          hint: null,
        },
      },
      {
        kind: "described",
        params: [],
        columns: [{ name: "one", typeOid: 23, tableOid: 0, columnNumber: 0 }],
      },
    ]);
  });

  it("should reply with the error of a connection opened by another copy of postgres", async () => {
    // ARRANGE
    const otherPostgres: typeof postgres = createRequire(import.meta.url)("postgres");
    const sql = otherPostgres(database().databaseUrl, { prepare: false, fetch_types: false });
    const host = new PostgresDatabaseHost({ key: "describe-other-copy", sql });

    // ACT
    const replies = await host
      .resolveRequests(buildDescribeRequests(["SELECT missing_column FROM member"], "a"))
      .finally(() => host.close());

    // ASSERT
    expect(replies.get("a:0")).toMatchObject({
      kind: "error",
      error: { message: 'column "missing_column" does not exist', code: "42703", position: 8 },
    });
  });

  it("should spread 174 describes over the pool of 10 connections", async () => {
    // ARRANGE
    const queries = loadBenchQueries();

    // ACT
    const { result: replies, stats } = await runThroughProxy({
      database: database(),
      run: (host) => host.resolveRequests(buildDescribeRequests(queries, "pool")),
    });

    // ASSERT
    expect(queries).toHaveLength(174);
    expect(replies.size).toBe(queries.length);
    expect(stats.connections).toBe(10);
  });

  it("should leave no prepared statement behind after 100 distinct describes", async () => {
    // ARRANGE
    const sql = postgres(database().databaseUrl, { max: 1, prepare: false, fetch_types: false });
    const host = new PostgresDatabaseHost({ key: "prepared-statements", sql });

    const texts = Array.from({ length: 100 }, (_, index) => `SELECT ${index} AS n, id FROM member`);

    // ACT
    const replies = await host.resolveRequests(buildDescribeRequests(texts, "many"));

    const [{ prepared }] = await sql<{ prepared: number }[]>`
      SELECT count(*)::int AS prepared FROM pg_prepared_statements
    `;

    await host.close();
    const isAllDescribed = [...replies.values()].every((reply) => reply.kind === "described");

    // ASSERT
    expect(replies.size).toBe(100);
    expect(isAllDescribed).toBe(true);
    expect(prepared).toBe(0);
  });
});
