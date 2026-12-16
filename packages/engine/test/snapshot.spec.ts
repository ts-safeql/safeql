import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabaseHost,
  loadSnapshot,
  type PostgresDatabaseHost,
  type CatalogSnapshot,
} from "../src/index";
import { buildRelationKey } from "../src/core/catalog";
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
