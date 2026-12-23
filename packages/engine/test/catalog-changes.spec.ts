import postgres, { type Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import {
  PostgresDatabaseHost,
  ResultCache,
  connectDatabaseHost,
  createEngine,
  runBatch,
  type TsType,
  type UnitOutcome,
} from "../src/index";
import { OPTIONS, RENDER_OPTIONS } from "../src/core/testing/catalog-fixture";
import { parser } from "../src/core/testing/engine";
import { useBenchDatabase } from "../src/host/testing/harness";

const database = useBenchDatabase();

describe("a batch after the catalog changes", () => {
  let host: PostgresDatabaseHost | undefined;

  beforeAll(() => {
    host = connectDatabaseHost({ databaseUrl: database().databaseUrl, checkUnions: false });
  });

  afterAll(async () => {
    await host?.close();
  });

  it("should see a column added as NOT NULL as not null", async () => {
    // ARRANGE
    await database().sql.unsafe("CREATE TABLE added_profile (id int NOT NULL)");
    await check(host, "SELECT id FROM added_profile");

    // ACT
    await database().sql.unsafe("ALTER TABLE added_profile ADD COLUMN bio text NOT NULL");
    const outcome = await check(host, "SELECT bio FROM added_profile");

    // ASSERT
    expect(renderColumns(outcome)).toEqual([["bio", "string"]]);
  });

  it("should see a column turned NOT NULL as not null", async () => {
    // ARRANGE
    await database().sql.unsafe("CREATE TABLE tightened_profile (bio text)");
    const before = await check(host, "SELECT bio FROM tightened_profile");

    // ACT
    await database().sql.unsafe("ALTER TABLE tightened_profile ALTER COLUMN bio SET NOT NULL");
    const after = await check(host, "SELECT bio FROM tightened_profile");

    // ASSERT
    expect(renderColumns(before)).toEqual([["bio", "string | null"]]);
    expect(renderColumns(after)).toEqual([["bio", "string"]]);
  });

  it("should see a column turned NOT NULL beside a user's cast from xid to text", async () => {
    // ARRANGE
    await database().sql.unsafe(`
      CREATE FUNCTION xid_as_zero(xid) RETURNS text LANGUAGE sql IMMUTABLE AS 'SELECT ''0''';
      CREATE CAST (xid AS text) WITH FUNCTION xid_as_zero(xid);
      CREATE TABLE cast_profile (bio text);
    `);

    const before = await check(host, "SELECT bio FROM cast_profile");

    // ACT
    await database().sql.unsafe("ALTER TABLE cast_profile ALTER COLUMN bio SET NOT NULL");
    const after = await check(host, "SELECT bio FROM cast_profile");
    await database().sql.unsafe("DROP CAST (xid AS text)");

    // ASSERT
    expect(renderColumns(before)).toEqual([["bio", "string | null"]]);
    expect(renderColumns(after)).toEqual([["bio", "string"]]);
  });

  it("should read a replaced view's new query", async () => {
    // ARRANGE
    await database().sql.unsafe(`
      CREATE TABLE viewed_profile (bio text, name text NOT NULL);
      CREATE VIEW profile_view AS SELECT bio AS label FROM viewed_profile;
    `);

    const before = await check(host, "SELECT label FROM profile_view");

    // ACT
    await database().sql.unsafe(
      "CREATE OR REPLACE VIEW profile_view AS SELECT name AS label FROM viewed_profile",
    );

    const after = await check(host, "SELECT label FROM profile_view");

    // ASSERT
    expect(renderColumns(before)).toEqual([["label", "string | null"]]);
    expect(renderColumns(after)).toEqual([["label", "string"]]);
  });

  it("should list an enum's added value", async () => {
    // ARRANGE
    await database().sql.unsafe(`
      CREATE TYPE profile_mood AS ENUM ('sad');
      CREATE TABLE moody_profile (mood profile_mood NOT NULL);
    `);

    const before = await check(host, "SELECT mood FROM moody_profile");

    // ACT
    await database().sql.unsafe("ALTER TYPE profile_mood ADD VALUE 'calm'");
    const after = await check(host, "SELECT mood FROM moody_profile");

    // ASSERT
    expect(renderColumns(before)).toEqual([["mood", "'sad'"]]);
    expect(renderColumns(after)).toEqual([["mood", "'sad' | 'calm'"]]);
  });

  it("should know a type created after the snapshot loaded", async () => {
    // ARRANGE
    await check(host, "SELECT 1 AS one");

    // ACT
    await database().sql.unsafe("CREATE TYPE profile_status AS ENUM ('active')");
    const outcome = await check(host, "SELECT 'active'::profile_status AS status");

    // ASSERT
    expect(renderColumns(outcome)).toEqual([["status", "'active'"]]);
  });

  it("should refresh extension ownership when operator membership changes", async () => {
    // ARRANGE
    const currentHost = host;

    if (currentHost === undefined) {
      throw new Error("The host is opened in beforeAll");
    }

    await database().sql.unsafe("CREATE EXTENSION IF NOT EXISTS citext");
    const [{ oid }] = await database().sql<{ oid: number }[]>`
      SELECT 'citext'::regtype::oid::int8 AS oid`;
    const citextOid = Number(oid);
    const findEquality = async () => {
      const snapshot = await currentHost.getSnapshot();
      return snapshot.operators.find((operator) => {
        return (
          operator.name === "=" &&
          operator.leftType === citextOid &&
          operator.rightType === citextOid
        );
      });
    };

    expect((await findEquality())?.extension).toBe("citext");

    // ACT
    await database().sql.unsafe("ALTER EXTENSION citext DROP OPERATOR = (citext, citext)");

    try {
      expect((await findEquality())?.extension).toBeNull();
    } finally {
      await database().sql.unsafe("ALTER EXTENSION citext ADD OPERATOR = (citext, citext)");
    }

    // ASSERT
    expect((await findEquality())?.extension).toBe("citext");
  });

  it("should see a change made after an unrelated write", async () => {
    // ARRANGE
    await database().sql.unsafe("CREATE TABLE written_profile (bio text)");
    await check(host, "SELECT bio FROM written_profile");
    await database().sql.unsafe("INSERT INTO written_profile VALUES ('hello')");
    await check(host, "SELECT bio FROM written_profile");

    // ACT
    await database().sql.unsafe("ALTER TABLE written_profile ALTER COLUMN bio SET NOT NULL");
    const outcome = await check(host, "SELECT bio FROM written_profile");

    // ASSERT
    expect(renderColumns(outcome)).toEqual([["bio", "string"]]);
  });

  it("should see a change once its open transaction commits", async () => {
    // ARRANGE
    await check(host, "SELECT 1 AS one");

    // ACT
    const before = await database().sql.begin(async (transaction) => {
      await transaction.unsafe("CREATE TYPE pending_mood AS ENUM ('calm')");
      return check(host, "SELECT 1 AS one");
    });

    const after = await check(host, "SELECT 'calm'::pending_mood AS mood");

    // ASSERT
    expect(before.kind).toBe("ok");
    expect(renderColumns(after)).toEqual([["mood", "'calm'"]]);
  });

  it("should see a table once its role is granted its schema", async () => {
    // ARRANGE
    await database().sql.unsafe(`
      CREATE SCHEMA granted;
      CREATE TABLE granted.profile (bio text NOT NULL);
      DO $$ BEGIN
        CREATE ROLE safeql_granted_reader LOGIN PASSWORD 'reader';
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;
    `);

    const readerUrl = new URL(database().databaseUrl);
    readerUrl.username = "safeql_granted_reader";
    readerUrl.password = "reader";
    const readerHost = connectDatabaseHost({ databaseUrl: readerUrl.href, checkUnions: false });
    onTestFinished(() => readerHost.close());
    const denied = await check(readerHost, "SELECT bio FROM granted.profile");

    // ACT
    await database().sql.unsafe("GRANT USAGE ON SCHEMA granted TO safeql_granted_reader");
    const granted = await check(readerHost, "SELECT bio FROM granted.profile");

    // ASSERT
    expect(denied.kind).toBe("diagnostics");
    expect(renderColumns(granted)).toEqual([["bio", "string"]]);
  });

  it("should not scan the catalog again while no transaction ran", async () => {
    // ARRANGE
    const sql = postgres(database().databaseUrl, { prepare: false, max: 1 });
    const idleHost = new PostgresDatabaseHost({ key: "idle", sql, checkUnions: false });
    await sql.unsafe("BEGIN");
    await idleHost.getSnapshot();
    const before = await countCastScans(sql);

    // ACT
    await idleHost.getSnapshot();
    const after = await countCastScans(sql);
    await idleHost.close();

    // ASSERT
    expect(after).toBe(before);
  });
});

async function countCastScans(sql: Sql): Promise<number> {
  const [{ scans }] = await sql.unsafe<[{ scans: number }]>(
    "SELECT seq_scan::int AS scans FROM pg_stat_xact_sys_tables WHERE relname = 'pg_cast'",
  );

  return scans;
}

const cache = new ResultCache();
const engine = createEngine(parser);

async function check(host: PostgresDatabaseHost | undefined, sql: string): Promise<UnitOutcome> {
  if (host === undefined) {
    throw new Error("The host is opened in beforeAll");
  }

  const units = [{ id: "unit", sql, params: [], sourcemaps: [] }];
  const options = OPTIONS;
  const renderOptions = RENDER_OPTIONS;
  const [outcome] = await runBatch({ engine, host, cache, units, options, renderOptions });
  return outcome;
}

function renderColumns(outcome: UnitOutcome) {
  if (outcome.kind !== "ok") {
    return outcome.diagnostics;
  }

  return outcome.rendered.output?.value.map(([name, type]) => [name, formatType(type)]);
}

function formatType(type: TsType): string {
  switch (type.kind) {
    case "type":
    case "literal":
      return type.value;
    case "union":
      return type.value.map(formatType).join(" | ");
    case "array":
      return `${formatType(type.value)}[]`;
    case "object":
      return `{ ${type.value.map(([key, value]) => `${key}: ${formatType(value)}`).join("; ")} }`;
  }
}
