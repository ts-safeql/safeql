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
  it("should read the catalog and its version in one message on one connection", async () => {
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

  it("should send one statement per check while the catalog does not change", async () => {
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

  it("should mark before-insert row triggers, views and nullable columns", async () => {
    // ARRANGE
    await database().sql.unsafe(`
      CREATE TABLE snapshot_triggered (id int, label text);
      CREATE FUNCTION snapshot_fill() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END';
      CREATE TRIGGER snapshot_fill BEFORE INSERT ON snapshot_triggered FOR EACH ROW EXECUTE FUNCTION snapshot_fill();
      CREATE VIEW snapshot_view AS SELECT id FROM snapshot_triggered;
    `);

    // ACT
    const snapshot = await loadFreshSnapshot(false);

    // ASSERT
    const findRelation = (name: string) => findRelationNamed(snapshot, name);

    expect(findRelation("snapshot_triggered")).toMatchObject({
      beforeInsertRowTrigger: true,
      columns: [
        { name: "id", notNull: "none" },
        { name: "label", notNull: "none" },
      ],
    });

    expect(findRelation("snapshot_view")).toMatchObject({ kind: "view" });
    expect(findRelation("snapshot_view")?.viewDefinition).toContain("snapshot_triggered");
    expect(toCatalogAccessor(snapshot).hasUserFunction("snapshot_fill")).toBe(true);
  });

  it("should list the commands an INSTEAD rule replaces, not a view's SELECT rule", async () => {
    // ARRANGE
    await database().sql.unsafe(`
      CREATE TABLE snapshot_drafted (id int NOT NULL);
      CREATE TABLE snapshot_drafts (id int);
      CREATE RULE snapshot_draft AS ON INSERT TO snapshot_drafted DO INSTEAD INSERT INTO snapshot_drafts VALUES (new.id);
      CREATE RULE snapshot_also AS ON UPDATE TO snapshot_drafted DO ALSO NOTIFY snapshot_drafted;
      CREATE VIEW snapshot_drafts_view AS SELECT id FROM snapshot_drafts;
    `);

    const host = connectDatabaseHost({ databaseUrl: database().databaseUrl, checkUnions: false });

    // ACT
    const snapshot = await host.getSnapshot();
    await host.close();

    // ASSERT
    expect(findRelationNamed(snapshot, "snapshot_drafted")?.insteadOf).toEqual(["insert"]);
    expect(findRelationNamed(snapshot, "snapshot_drafts_view")?.insteadOf).toEqual([]);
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

  it("should read valid unique indexes with their key columns and partial predicate", async () => {
    // ARRANGE
    await database().sql.unsafe(`
      CREATE TABLE snapshot_keyed (id int PRIMARY KEY, first_name text, last_name text, email text, CONSTRAINT snapshot_keyed_names UNIQUE (first_name, last_name) INCLUDE (email));
      CREATE UNIQUE INDEX snapshot_keyed_email ON snapshot_keyed (email) WHERE email <> '';
      CREATE UNIQUE INDEX snapshot_keyed_lower ON snapshot_keyed (lower(last_name));
      CREATE INDEX snapshot_keyed_plain ON snapshot_keyed (last_name);
    `);

    // ACT
    const snapshot = await loadFreshSnapshot(false);

    // ASSERT
    const unique = { kind: "unique", primary: false, deferrable: false } as const;

    expect(findRelationNamed(snapshot, "snapshot_keyed")?.keyIndexes).toEqual([
      {
        name: "snapshot_keyed_email",
        ...unique,
        keyColumns: [4],
        predicate: "(email <> ''::text)",
      },
      { name: "snapshot_keyed_lower", ...unique, keyColumns: [0], predicate: null },
      { name: "snapshot_keyed_names", ...unique, keyColumns: [2, 3], predicate: null },
      { name: "snapshot_keyed_pkey", ...unique, primary: true, keyColumns: [1], predicate: null },
    ]);
  });

  it("should read every INSERT rule's definition for RETURNING through INSTEAD rules", async () => {
    // ARRANGE
    await database().sql.unsafe(`
      CREATE TABLE snapshot_ruled (id int NOT NULL);
      CREATE TABLE snapshot_ruled_draft (id int);
      CREATE RULE snapshot_ruled_draft AS ON INSERT TO snapshot_ruled
        DO INSTEAD INSERT INTO snapshot_ruled_draft VALUES (new.id) RETURNING snapshot_ruled_draft.id;
      CREATE RULE snapshot_ruled_skip AS ON UPDATE TO snapshot_ruled DO INSTEAD NOTHING;
    `);

    // ACT
    const snapshot = await loadFreshSnapshot(false);

    // ASSERT
    const rules = findRelationNamed(snapshot, "snapshot_ruled")?.insertRules ?? [];
    const flattened = rules.map((rule) => rule.replace(/\s+/g, " "));

    expect(flattened).toEqual([
      "CREATE RULE snapshot_ruled_draft AS ON INSERT TO public.snapshot_ruled DO INSTEAD INSERT INTO snapshot_ruled_draft (id) VALUES (new.id) RETURNING snapshot_ruled_draft.id;",
    ]);

    expect(findRelationNamed(snapshot, "snapshot_ruled_draft")?.insertRules).toEqual([]);
  });

  it("should read ON CONFLICT refusals, how a column refuses NULL and view checks", async () => {
    // ARRANGE
    await database().sql.unsafe(`
      CREATE DOMAIN snapshot_handle AS text NOT NULL DEFAULT 'x';
      CREATE TABLE snapshot_hold (
        seat text CONSTRAINT snapshot_hold_seat UNIQUE DEFERRABLE,
        slot int4range,
        handle snapshot_handle DEFAULT NULL,
        "Line" text CHECK ("Line" IS NOT NULL),
        CONSTRAINT snapshot_hold_slot EXCLUDE USING gist (slot WITH &&)
      );
      CREATE VIEW snapshot_hold_checked AS SELECT seat FROM snapshot_hold WITH CHECK OPTION;
      CREATE VIEW snapshot_hold_local AS SELECT seat FROM snapshot_hold WITH LOCAL CHECK OPTION;
      CREATE FUNCTION snapshot_hold_write() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END';
      CREATE TRIGGER snapshot_hold_write INSTEAD OF INSERT OR UPDATE ON snapshot_hold_local
        FOR EACH ROW EXECUTE FUNCTION snapshot_hold_write();
    `);

    // ACT
    const snapshot = await loadFreshSnapshot(false);

    // ASSERT
    const hold = findRelationNamed(snapshot, "snapshot_hold");
    const local = findRelationNamed(snapshot, "snapshot_hold_local");

    const keyIndexes = hold?.keyIndexes.map(({ name, kind, deferrable }) => {
      return [name, kind, deferrable];
    });

    const columns = hold?.columns.map((column) => [column.notNull, column.default]);

    expect(keyIndexes).toEqual([
      ["snapshot_hold_seat", "unique", true],
      ["snapshot_hold_slot", "exclusion", false],
    ]);

    expect(columns).toEqual([
      ["none", "none"],
      ["none", "none"],
      ["none", "null"],
      ["checked", "none"],
    ]);

    expect(findRelationNamed(snapshot, "snapshot_hold_checked")?.cascadedCheckOption).toBe(true);
    expect([local?.cascadedCheckOption, local?.insteadOf]).toEqual([false, ["insert", "update"]]);
  });

  it("should read only NOT NULL, valid, immediate foreign keys between RLS-free tables", async () => {
    // ARRANGE
    await database().sql.unsafe(`
      CREATE TABLE snapshot_team (id int PRIMARY KEY, name text NOT NULL, UNIQUE (id, name));
      CREATE TABLE snapshot_hidden_team (id int PRIMARY KEY);
      ALTER TABLE snapshot_hidden_team ENABLE ROW LEVEL SECURITY;
      CREATE TABLE snapshot_member (
        id int PRIMARY KEY,
        team_id int NOT NULL REFERENCES snapshot_team,
        optional_team_id int REFERENCES snapshot_team,
        deferred_team_id int NOT NULL REFERENCES snapshot_team DEFERRABLE INITIALLY IMMEDIATE,
        pending_team_id int NOT NULL,
        hidden_team_id int NOT NULL REFERENCES snapshot_hidden_team,
        team_name text NOT NULL,
        FOREIGN KEY (team_id, team_name) REFERENCES snapshot_team (id, name)
      );
      ALTER TABLE snapshot_member ADD FOREIGN KEY (pending_team_id) REFERENCES snapshot_team NOT VALID;
      CREATE TABLE snapshot_guarded_member (team_id int NOT NULL REFERENCES snapshot_team);
      ALTER TABLE snapshot_guarded_member ENABLE ROW LEVEL SECURITY;
      CREATE TABLE snapshot_parent_member (team_id int NOT NULL REFERENCES snapshot_team);
      CREATE TABLE snapshot_child_member () INHERITS (snapshot_parent_member);
    `);

    // ACT
    const snapshot = await loadFreshSnapshot(false);

    // ASSERT
    const findRelation = (name: string) => findRelationNamed(snapshot, name);
    const team = findRelation("snapshot_team")?.oid;

    expect(findRelation("snapshot_member")?.foreignKeys).toEqual([
      { column: 2, references: team, referencedColumn: 1 },
    ]);

    expect(findRelation("snapshot_guarded_member")?.foreignKeys).toEqual([]);
    expect(findRelation("snapshot_parent_member")?.foreignKeys).toEqual([]);
  });

  it("should load single-column checks only when check unions are on", async () => {
    // ARRANGE
    await database().sql.unsafe(
      "CREATE TABLE snapshot_checked (status text CHECK (status IN ('open', 'closed')), a int, b int, CHECK (a < b))",
    );

    // ACT
    const [checked, unchecked] = await Promise.all([
      loadFreshSnapshot(true),
      loadFreshSnapshot(false),
    ]);

    // ASSERT
    const relation = findRelationNamed(checked, "snapshot_checked")?.oid;
    const relationChecks = checked.checks.filter((check) => check.relation === relation);

    expect(relationChecks).toEqual([
      { relation, column: 1, domain: 0, definition: expect.stringContaining("open") },
    ]);

    expect(unchecked.checks).toEqual([]);
  });

  it("should load domain checks and leave out NOT VALID and NO INHERIT checks", async () => {
    // ARRANGE
    await database().sql.unsafe(`
      CREATE DOMAIN snapshot_mood AS text CHECK (VALUE IN ('ok', 'sad'));
      CREATE TABLE snapshot_unchecked (a text CHECK (a IN ('x')) NO INHERIT, b text);
      ALTER TABLE snapshot_unchecked ADD CONSTRAINT b_listed CHECK (b IN ('y')) NOT VALID;
    `);

    const sql = postgres(database().databaseUrl, { onnotice: () => {} });

    // ACT
    const snapshot = await loadSnapshot(sql, { checkUnions: true });
    await sql.end();

    // ASSERT
    const relation = findRelationNamed(snapshot, "snapshot_unchecked")?.oid;
    const domain = [...snapshot.types.values()].find((type) => type.name === "snapshot_mood");
    const relationChecks = snapshot.checks.filter((check) => check.relation === relation);
    const domainChecks = snapshot.checks.filter((check) => check.domain === domain?.oid);

    expect(relationChecks).toEqual([]);

    expect(domainChecks).toEqual([
      { relation: 0, column: 0, domain: domain?.oid, definition: expect.stringContaining("sad") },
    ]);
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

  it("should read a function's search_path setting as a list of names", async () => {
    // ARRANGE
    await database().sql.begin((sql) => {
      return sql.unsafe(`
        SELECT pg_catalog.set_config('search_path', 'Snapshot_Path, "Snapshot, ""Quoted""", "$user"', true);
        CREATE FUNCTION public.snapshot_path_names() RETURNS SETOF int LANGUAGE sql STABLE SET search_path FROM CURRENT AS 'SELECT 1';
      `);
    });

    // ACT
    const snapshot = await loadFreshSnapshot(false);

    // ASSERT
    const [row] = toCatalogAccessor(snapshot).findFunctionRows("snapshot_path_names");
    expect(row?.body?.searchPath).toEqual(["snapshot_path", 'Snapshot, "Quoted"', "$user"]);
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

  it("should change after a foreign key drop or a table turning on row-level security", async () => {
    // ARRANGE
    await database().sql.unsafe(
      "CREATE TABLE fingerprint_member (team_id int NOT NULL CONSTRAINT fingerprint_team REFERENCES team)",
    );

    const before = await loadFingerprint(host);

    // ACT
    await database().sql.unsafe("ALTER TABLE fingerprint_member DROP CONSTRAINT fingerprint_team");
    const dropped = await loadFingerprint(host);
    await database().sql.unsafe("ALTER TABLE team ENABLE ROW LEVEL SECURITY");
    const guarded = await loadFingerprint(host);

    // ASSERT
    expect(new Set([before, dropped, guarded]).size).toBe(3);
  });

  it("should load a NOT VALID NOT NULL as not-valid and refingerprint on validation", async ({
    skip,
  }) => {
    // ARRANGE
    const [{ server_version_num }] = await database().sql`SHOW server_version_num`;

    if (Number(server_version_num) < 180000) {
      skip();
    }

    await database().sql.unsafe(`
      CREATE TABLE fingerprint_legacy (id int PRIMARY KEY, x int);
      ALTER TABLE fingerprint_legacy ADD CONSTRAINT fingerprint_legacy_x NOT NULL x NOT VALID;
    `);

    const pending = await loadFreshSnapshot(false);
    const before = await loadFingerprint(host);

    // ACT
    await database().sql.unsafe(
      "ALTER TABLE fingerprint_legacy VALIDATE CONSTRAINT fingerprint_legacy_x",
    );

    const validated = await loadFingerprint(host);

    // ASSERT
    const [, xColumn] = findRelationNamed(pending, "fingerprint_legacy")?.columns ?? [];

    expect(xColumn?.notNull).toBe("not-valid");
    expect(validated).not.toBe(before);
  });

  it.each([
    ["a unique index", "CREATE UNIQUE INDEX ON fingerprint_fact (code)"],
    ["a domain's NOT NULL", "ALTER DOMAIN fingerprint_code SET NOT NULL"],
    [
      "a before-insert row trigger",
      "CREATE TRIGGER fingerprint_fact_fill BEFORE INSERT ON fingerprint_fact FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger()",
    ],
    [
      "an INSTEAD rule",
      "CREATE RULE fingerprint_fact_skip AS ON INSERT TO fingerprint_fact DO INSTEAD NOTHING",
    ],
    ["a cast", "CREATE CAST (fingerprint_code AS int4) WITH INOUT"],
    [
      "a function",
      "CREATE FUNCTION fingerprint_code_length(fingerprint_code) RETURNS int LANGUAGE sql AS 'SELECT 0'",
    ],
    ["a column's NOT NULL", "ALTER TABLE fingerprint_fact ALTER COLUMN code SET NOT NULL"],
    ["an enum value", "ALTER TYPE fingerprint_mood ADD VALUE 'calm'"],
    [
      "a view's query",
      "CREATE OR REPLACE VIEW fingerprint_view AS SELECT code FROM fingerprint_fact WHERE code IS NOT NULL",
    ],
  ])("should change after %s, which the snapshot reads", async (_, change) => {
    // ARRANGE
    await database().sql.unsafe(`
      DROP TABLE IF EXISTS fingerprint_fact CASCADE;
      DROP DOMAIN IF EXISTS fingerprint_code CASCADE;
      DROP TYPE IF EXISTS fingerprint_mood;
      CREATE DOMAIN fingerprint_code AS text;
      CREATE TYPE fingerprint_mood AS ENUM ('sad');
      CREATE TABLE fingerprint_fact (code fingerprint_code);
      CREATE VIEW fingerprint_view AS SELECT code FROM fingerprint_fact;
    `);

    const before = await loadFingerprint(host);

    // ACT
    await database().sql.unsafe(change);
    const after = await loadFingerprint(host);

    // ASSERT
    expect(after).not.toBe(before);
  });

  it("should change after the owner of a SECURITY DEFINER function is renamed", async () => {
    // ARRANGE
    await database().sql.unsafe(`
      DROP ROLE IF EXISTS fingerprint_owner, fingerprint_keeper;
      CREATE ROLE fingerprint_owner;
      CREATE FUNCTION fingerprint_owned() RETURNS SETOF int LANGUAGE sql SECURITY DEFINER AS 'SELECT 1';
      ALTER FUNCTION fingerprint_owned() OWNER TO fingerprint_owner;
    `);

    const before = await loadFingerprint(host);

    // ACT
    await database().sql.unsafe("ALTER ROLE fingerprint_owner RENAME TO fingerprint_keeper");
    const after = await loadFingerprint(host);

    // ASSERT
    expect(after).not.toBe(before);
  });

  it("should change after CREATE OPERATOR", async () => {
    // ARRANGE
    const before = await loadFingerprint(host);

    // ACT
    await database().sql.unsafe(
      "CREATE OPERATOR public.=== (LEFTARG = int4, RIGHTARG = int4, FUNCTION = int4eq)",
    );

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
