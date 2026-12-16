import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabaseHost,
  loadSnapshot,
  type PostgresDatabaseHost,
  type CatalogSnapshot,
} from "../src/index";
import { buildRelationKey, toCatalogAccessor } from "../src/core/catalog";
import { countStatements, runThroughProxy, useBenchDatabase } from "../src/host/testing/harness";

const database = useBenchDatabase();

describe("snapshot", () => {
  it("should read the checksum and the catalog in one message on one connection", async () => {
    // ARRANGE
    const checkUnions = true;

    // ACT
    const { stats } = await runThroughProxy({
      database: database(),
      checkUnions,
      run: (host) => host.getSnapshot(),
    });

    // ASSERT
    expect(countStatements(stats)).toBe(1);
    expect(stats.connections).toBe(1);
  });

  it("should send only the catalog checksum while the catalog does not change", async () => {
    // ARRANGE
    const checkUnions = true;

    // ACT
    const { stats } = await runThroughProxy({
      database: database(),
      checkUnions,
      run: async (host) => {
        await host.getSnapshot();
        await host.getSnapshot();
        await host.getSnapshot();
      },
    });

    // ASSERT
    expect(countStatements(stats)).toBe(3);
  });

  it("should read columns with their not-null state, defaults and identity", async () => {
    // ARRANGE
    const checkUnions = false;

    await database().sql.unsafe(
      "CREATE TABLE snapshot_note (body varchar(10) DEFAULT NULL::varchar(10))",
    );

    // ACT
    const snapshot = await loadFreshSnapshot(checkUnions);

    // ASSERT
    expect(findRelationNamed(snapshot, "member")).toMatchObject({
      schema: "public",
      name: "member",
      kind: "table",
      inheritors: [],
      beforeInsertRowTrigger: false,
      beforeUpdateRowTrigger: false,
      viewDefinition: null,
      columns: [
        {
          number: 1,
          name: "id",
          typeOid: 23,
          notNull: "enforced",
          default: "none",
          identity: "a",
          generated: "",
        },
        {
          number: 2,
          name: "first_name",
          typeOid: 25,
          notNull: "enforced",
          default: "none",
          identity: "",
          generated: "",
        },
        {
          number: 3,
          name: "last_name",
          typeOid: 25,
          notNull: "enforced",
          default: "none",
          identity: "",
          generated: "",
        },
      ],
    });

    expect(findRelationNamed(snapshot, "snapshot_note")?.columns).toMatchObject([
      { name: "body", default: "null" },
    ]);

    expect(snapshot.serverVersion).toBeGreaterThanOrEqual(130000);
    expect(snapshot.searchPath).toContain("public");
    expect(snapshot.fingerprint).toMatch(/^[0-9a-f]{32}$/);
  });

  it("should read enum labels in sort order and domain base types", async () => {
    // ARRANGE
    const checkUnions = false;

    // ACT
    const snapshot = await loadFreshSnapshot(checkUnions);

    // ASSERT
    const types = [...snapshot.types.values()];
    const role = types.find((type) => type.name === "role");
    const email = types.find((type) => type.name === "email");

    expect(role).toMatchObject({
      kind: "enum",
      enumLabels: ["owner", "admin", "editor", "contributor", "viewer", "guest"],
    });

    expect(email).toMatchObject({
      kind: "domain",
      domainBase: 25,
      domainNotNull: false,
    });

    expect(snapshot.types.get(1009)).toMatchObject({ name: "_text", element: 25 });
  });

  it("should leave out a user's function in a schema off the search_path", async () => {
    // ARRANGE
    await database().sql.unsafe(`
      CREATE SCHEMA snapshot_offpath;
      CREATE FUNCTION snapshot_offpath.snapshot_hidden(int) RETURNS int LANGUAGE sql IMMUTABLE AS 'SELECT 1';
      CREATE FUNCTION public.snapshot_visible(int) RETURNS int LANGUAGE sql IMMUTABLE AS 'SELECT 1';
    `);

    // ACT
    const snapshot = await loadFreshSnapshot(false);

    // ASSERT
    const catalog = toCatalogAccessor(snapshot);
    expect(catalog.hasUserFunction("snapshot_hidden")).toBe(false);
    expect(catalog.hasUserFunction("snapshot_visible")).toBe(true);
  });

  it("should list both types of a cast that a user's function performs, by oid", async () => {
    // ARRANGE
    await database().sql.unsafe(`
      CREATE TYPE snapshot_pair AS (a int, b int);
      CREATE FUNCTION snapshot_pair_text(snapshot_pair) RETURNS text LANGUAGE sql IMMUTABLE AS 'SELECT NULL::text';
      CREATE CAST (snapshot_pair AS text) WITH FUNCTION snapshot_pair_text(snapshot_pair);
    `);

    const [{ oid }] = await database().sql<{ oid: number }[]>`
      SELECT 'snapshot_pair'::regtype::oid::int8 AS oid`;

    // ACT
    const snapshot = await loadFreshSnapshot(false);

    // ASSERT
    const catalog = toCatalogAccessor(snapshot);
    const userCasts = [25, Number(oid), 23].map((type) => catalog.hasUserCast(type));

    expect(userCasts).toEqual([true, true, false]);
  });

  it("should read every function, operator and cast with its types", async () => {
    // ARRANGE
    const checkUnions = false;

    // ACT
    const snapshot = await loadFreshSnapshot(checkUnions);

    // ASSERT
    const catalog = toCatalogAccessor(snapshot);
    const lower = catalog.findFunctionRows("lower").map((row) => row.argTypes);
    const concat = catalog.findOperatorRows("||").map((row) => [row.leftType, row.rightType]);
    const boolCasts = catalog.findCastRows(16);
    const castsOnBool = boolCasts.filter((row) => row.sourceType === 16 || row.targetType === 16);

    expect(lower).toContainEqual([25]);
    expect(concat).toContainEqual([25, 25]);
    expect(castsOnBool).toHaveLength(boolCasts.length);
    expect(boolCasts).not.toHaveLength(0);
  });

  it("should read argument types beside a user's cast from oidvector to text", async () => {
    // ARRANGE
    await database().sql.unsafe(`
      CREATE FUNCTION snapshot_oidvector_null(oidvector) RETURNS text LANGUAGE sql IMMUTABLE AS 'SELECT NULL::text';
      CREATE CAST (oidvector AS text) WITH FUNCTION snapshot_oidvector_null(oidvector);
    `);

    // ACT
    const snapshot = await loadFreshSnapshot(false);
    await database().sql.unsafe("DROP CAST (oidvector AS text)");

    // ASSERT
    const md5 = toCatalogAccessor(snapshot).findFunctionRows("md5");
    const signatures = md5.map((row) => row.argTypes);

    expect(signatures).toContainEqual([25]);
  });

  it("should read argument types beside a user's to_json first on the search_path", async () => {
    // ARRANGE
    const databaseName = new URL(database().databaseUrl).pathname.slice(1);

    await database().sql.unsafe(`
      CREATE FUNCTION public.to_json(oid[]) RETURNS json LANGUAGE sql IMMUTABLE AS 'SELECT ''[]''::json';
      ALTER DATABASE "${databaseName}" SET search_path = public, pg_catalog;
    `);

    // ACT
    const snapshot = await loadFreshSnapshot(false);

    await database().sql.unsafe(`
      ALTER DATABASE "${databaseName}" RESET search_path;
      DROP FUNCTION public.to_json(oid[]);
    `);

    // ASSERT
    const lower = toCatalogAccessor(snapshot).findFunctionRows("lower");
    const signatures = lower.map((row) => row.argTypes);

    expect(signatures).toContainEqual([25]);
  });

  it("should load beside a user function that overloads a built-in it calls", async () => {
    // ARRANGE
    await database().sql.unsafe(
      "CREATE FUNCTION pg_catalog.cardinality(int8[]) RETURNS int LANGUAGE sql AS 'SELECT 7'",
    );

    const sql = postgres(database().databaseUrl, { onnotice: () => {} });

    // ACT
    const loaded = await loadSnapshot(sql, { checkUnions: true }).then(
      () => "loaded",
      (error: unknown) => error,
    );

    await sql.end();
    await database().sql.unsafe("DROP FUNCTION pg_catalog.cardinality(int8[])");

    // ASSERT
    expect(loaded).toBe("loaded");
  });

  it("should read the server version past a user's cast from text to int4", async () => {
    // ARRANGE
    await database().sql.unsafe(`
      CREATE FUNCTION snapshot_text_int4_zero(text) RETURNS int4 LANGUAGE sql IMMUTABLE AS 'SELECT 0';
      CREATE CAST (text AS int4) WITH FUNCTION snapshot_text_int4_zero(text);
    `);

    const [{ server_version_num }] = await database().sql<{ server_version_num: string }[]>`
      SHOW server_version_num`;

    const sql = postgres(database().databaseUrl, { onnotice: () => {} });

    // ACT
    const snapshot = await loadSnapshot(sql, { checkUnions: false });
    await sql.end();

    await database().sql.unsafe(`
      DROP CAST (text AS int4);
      DROP FUNCTION snapshot_text_int4_zero(text);
    `);

    // ASSERT
    expect(snapshot.serverVersion).toBe(Number(server_version_num));
  });

  it("should work on a connection that parses types and prepares statements", async () => {
    // ARRANGE
    const sql = postgres(database().databaseUrl, { onnotice: () => {} });

    // ACT
    const snapshot = await loadSnapshot(sql, { checkUnions: true });
    await sql.end();

    // ASSERT
    expect(findRelationNamed(snapshot, "member")?.columns).toHaveLength(3);
    expect(snapshot.searchPath).toContain("public");
  });

  it("should read the search path past a user's array_to_json ahead of pg_catalog", async () => {
    // ARRANGE
    const databaseName = new URL(database().databaseUrl).pathname.slice(1);

    await database().sql.unsafe(`
      CREATE SCHEMA "Snapshot, Schema";
      CREATE FUNCTION public.array_to_json(name[]) RETURNS json LANGUAGE sql IMMUTABLE AS 'SELECT ''[]''::json';
      ALTER DATABASE "${databaseName}" SET search_path = "Snapshot, Schema", public, pg_catalog;
    `);

    const host = connectDatabaseHost({ databaseUrl: database().databaseUrl, checkUnions: false });

    // ACT
    const snapshot = await host.getSnapshot();
    await host.close();

    await database().sql.unsafe(`
      ALTER DATABASE "${databaseName}" RESET search_path;
      DROP FUNCTION public.array_to_json(name[]);
      DROP SCHEMA "Snapshot, Schema";
    `);

    // ASSERT
    expect(snapshot.searchPath).toEqual(["Snapshot, Schema", "public", "pg_catalog"]);
  });
});

describe("fingerprint on a host kept open", () => {
  let host: PostgresDatabaseHost | undefined;

  beforeAll(() => {
    host = connectDatabaseHost({ databaseUrl: database().databaseUrl, checkUnions: false });
  });

  afterAll(async () => {
    await host?.close();
  });

  it("should stay the same while the schema does not change", async () => {
    // ARRANGE
    const first = await loadFingerprint(host);

    // ACT
    const second = await loadFingerprint(host);

    // ASSERT
    expect(first).toBe(second);
  });

  it("should change after ALTER TABLE ... ADD COLUMN", async () => {
    // ARRANGE
    const before = await loadFingerprint(host);

    // ACT
    await database().sql.unsafe("ALTER TABLE team ADD COLUMN fingerprint_change text");
    const after = await loadFingerprint(host);

    // ASSERT
    expect(after).not.toBe(before);
  });
});

async function loadFreshSnapshot(checkUnions: boolean) {
  const host = connectDatabaseHost({ databaseUrl: database().databaseUrl, checkUnions });
  const snapshot = await host.getSnapshot();
  await host.close();
  return snapshot;
}

async function loadFingerprint(host: PostgresDatabaseHost | undefined) {
  const snapshot = await host?.getSnapshot();
  return snapshot?.fingerprint;
}

function findRelationNamed(snapshot: CatalogSnapshot, name: string) {
  return snapshot.relations.get(
    snapshot.relationsByName.get(buildRelationKey("public", name)) ?? 0,
  );
}
