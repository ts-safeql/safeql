import { createHash } from "node:crypto";
import type { Sql } from "postgres";
import {
  buildRelationKey,
  type CastRow,
  type CatalogCheck,
  type CatalogKeyIndex,
  type CatalogRelation,
  type CatalogRelationColumn,
  type CatalogSnapshot,
  type CatalogType,
  type FunctionBody,
  type FunctionRow,
  type OperatorRow,
} from "../core/catalog";
import { quoteLiteral } from "../core/sql-text";
import type { Oid, StatementKind } from "../core/types";

interface TypeRow {
  readonly oid: Oid;
  readonly schema: string;
  readonly name: string;
  readonly kind: string;
  readonly element: Oid;
  readonly category: string;
  readonly preferred: boolean;
  readonly domainBase: Oid;
  readonly domainNotNull: boolean;
  readonly domainHasDefault: boolean;
  readonly relation: Oid;
}

interface RelationRow {
  readonly oid: Oid;
  readonly schema: string;
  readonly name: string;
  readonly kind: string;
  readonly beforeInsertRowTrigger: boolean;
  readonly beforeUpdateRowTrigger: boolean;
  readonly cascadedCheckOption: boolean;
}

interface OwnedValue<Value> {
  readonly owner: Oid;
  readonly value: Value;
}

interface KeyIndexRow {
  readonly owner: Oid;
  readonly name: string;
  readonly kind: CatalogKeyIndex["kind"];
  readonly primary: boolean;
  readonly deferrable: boolean;
  readonly keys: string;
  readonly keyCount: number;
  readonly predicate: string | null;
}

interface ColumnRow {
  readonly owner: Oid;
  readonly number: number;
  readonly name: string;
  readonly typeOid: Oid;
  readonly notNull: CatalogRelationColumn["notNull"];
  readonly default: CatalogRelationColumn["default"];
  readonly identity: CatalogRelationColumn["identity"];
  readonly generated: CatalogRelationColumn["generated"];
}

interface GenerationRow {
  readonly owner: Oid;
  readonly column: number;
  readonly value: string;
}

interface ForeignKeyRow {
  readonly owner: Oid;
  readonly column: number;
  readonly references: Oid;
  readonly referencedColumn: number;
}

interface FunctionBodyRow {
  readonly sql: string;
  readonly atomic: boolean;
  readonly strict: boolean;
  readonly argNames: readonly string[];
  readonly resultColumns: readonly (string | null)[] | null;
  readonly resultTypes: readonly Oid[];
  readonly searchPath: string | null;
  readonly definer: string | null;
}

interface FunctionArgumentsRow {
  readonly name: string;
  readonly schema: string;
  readonly oid: Oid;
  readonly argTypes: string;
  readonly resultType: Oid;
  readonly variadicType: Oid;
  readonly defaultCount: number;
  readonly returnsSet: boolean;
  readonly volatile: boolean;
  readonly extension: string | null;
  readonly body: FunctionBodyRow | null;
}

interface HiddenSchemaRow {
  readonly role: string;
  readonly schema: string;
}

interface ServerRow {
  serverVersion: string;
  searchPath: string | string[];
  searchPathSetting: string;
  user: string;
}

interface PrintedParts {
  readonly viewDefinitions: readonly OwnedValue<string>[];
  readonly generations: readonly GenerationRow[];
  readonly atomicBodies: readonly OwnedValue<string>[];
  readonly argDefaults: readonly OwnedValue<string>[];
}

interface ToFunctionBodyOptions {
  readonly row: FunctionBodyRow;
  readonly sql: string;
  readonly argDefaults: string | null;
}

interface BuildFunctionsOptions {
  readonly rows: readonly FunctionArgumentsRow[];
  readonly printed: PrintedParts;
}

interface RelationParts {
  readonly printed: PrintedParts;
  readonly relations: readonly RelationRow[];
  readonly inheritors: readonly OwnedValue<Oid>[];
  readonly insteadOf: readonly OwnedValue<StatementKind>[];
  readonly insertRules: readonly OwnedValue<string>[];
  readonly columns: readonly ColumnRow[];
  readonly keyIndexes: readonly KeyIndexRow[];
  readonly foreignKeys: readonly ForeignKeyRow[];
}

type CatalogParts = [
  types: TypeRow[],
  enumLabels: OwnedValue<string>[],
  relations: RelationRow[],
  inheritors: OwnedValue<Oid>[],
  insteadOf: OwnedValue<StatementKind>[],
  insertRules: OwnedValue<string>[],
  columns: ColumnRow[],
  keyIndexes: KeyIndexRow[],
  foreignKeys: ForeignKeyRow[],
  functions: FunctionArgumentsRow[],
  operators: OperatorRow[],
  casts: CastRow[],
  hiddenSchemas: HiddenSchemaRow[],
  checks?: CatalogCheck[],
];

type CatalogVersion = Readonly<{ transactions: string | null; checksum: string }>;
type CatalogVersionRow = Readonly<{ transactions: string | null; checksum: string | null }>;

type CatalogRows = [
  setTransaction: never[],
  server: [ServerRow],
  viewDefinitions: OwnedValue<string>[],
  generations: GenerationRow[],
  atomicBodies: OwnedValue<string>[],
  argDefaults: OwnedValue<string>[],
  searchPath: unknown[],
  version: [CatalogVersion],
  ...parts: CatalogParts,
];

interface BuildSnapshotOptions {
  readonly server: ServerRow;
  readonly version: CatalogVersion;
  readonly printed: PrintedParts;
  readonly parts: CatalogParts;
}

export interface LoadedCatalog {
  readonly snapshot: CatalogSnapshot;
  version: CatalogVersion;
}

export async function readCatalogWithVersion(
  sql: Sql,
  options: { readonly checkUnions: boolean },
): Promise<LoadedCatalog> {
  const statements = [
    ONE_SNAPSHOT_STATEMENT,
    SERVER_STATEMENT,
    VIEW_DEFINITIONS_STATEMENT,
    GENERATIONS_STATEMENT,
    ATOMIC_BODIES_STATEMENT,
    ARG_DEFAULTS_STATEMENT,
    CATALOG_SEARCH_PATH_STATEMENT,
    buildVersionStatement(null),
    TYPES_STATEMENT,
    ENUM_LABELS_STATEMENT,
    RELATIONS_STATEMENT,
    INHERITORS_STATEMENT,
    INSTEAD_OF_STATEMENT,
    INSERT_RULES_STATEMENT,
    COLUMNS_STATEMENT,
    KEY_INDEXES_STATEMENT,
    FOREIGN_KEYS_STATEMENT,
    FUNCTIONS_STATEMENT,
    OPERATORS_STATEMENT,
    CASTS_STATEMENT,
    HIDDEN_SCHEMAS_STATEMENT,
    ...(options.checkUnions ? [CHECKS_STATEMENT] : []),
  ];

  const rows = await sql.unsafe<CatalogRows>(statements.join(";\n")).simple();
  const [, [server], viewDefinitions, generations, atomicBodies, argDefaults, , [version]] = rows;
  const printed = { viewDefinitions, generations, atomicBodies, argDefaults };
  const parts = rows.slice(8) as CatalogParts;

  return { snapshot: buildSnapshot({ server, version, printed, parts }), version };
}

function buildSnapshot(options: BuildSnapshotOptions): CatalogSnapshot {
  const { server, version, printed, parts } = options;
  const [types, enumLabels, relationRows, inheritors, insteadOf, insertRules] = parts;
  const [, , , , , , columns, keyIndexes, foreignKeys, functions, operators, casts] = parts;
  const [, , , , , , , , , , , , hiddenSchemas, checks = []] = parts;
  const hiddenByRole = Map.groupBy(hiddenSchemas, ({ role }) => role);
  const labels = groupByOwner(enumLabels);

  const relations = buildRelations({
    printed,
    relations: relationRows,
    inheritors,
    insteadOf,
    insertRules,
    columns,
    keyIndexes,
    foreignKeys,
  });

  return {
    fingerprint: hashRows([version.checksum, server, printed, parts]),
    serverVersion: Number(server.serverVersion),
    searchPath: toSearchPath(server.searchPath),
    searchPathSetting: splitIdentifierList(server.searchPathSetting) ?? [],
    user: server.user,
    hiddenSchemas: new Map(
      [...hiddenByRole].map(([role, rows]) => [role, rows.map(({ schema }) => schema)]),
    ),
    relations: new Map(relations.map((relation) => [relation.oid, relation])),
    relationsByName: new Map(
      relations.map(({ schema, name, oid }) => [buildRelationKey(schema, name), oid]),
    ),
    types: new Map(types.map((row) => [row.oid, toCatalogType(row, labels.get(row.oid) ?? [])])),
    checks: [...checks],
    functions: buildFunctions({ rows: functions, printed }),
    operators: [...operators],
    casts: [...casts],
  };
}

function buildRelations(parts: RelationParts): CatalogRelation[] {
  const inheritors = groupByOwner(parts.inheritors);
  const insteadOf = groupByOwner(parts.insteadOf);
  const insertRules = groupByOwner(parts.insertRules);

  const { printed } = parts;

  const viewDefinitions = toValuesByOwner(printed.viewDefinitions);

  const generations = new Map(
    printed.generations.map(({ owner, column, value }) => [`${owner}:${column}`, value]),
  );

  const columns = groupByOwner(
    parts.columns.map(({ owner, ...column }) => {
      const generation = generations.get(`${owner}:${column.number}`) ?? null;
      return { owner, value: { ...column, generation } };
    }),
  );

  const keyIndexes = groupByOwner(
    parts.keyIndexes.map(({ owner, keys, keyCount, ...index }) => {
      return { owner, value: { ...index, keyColumns: toNumbers(keys).slice(0, keyCount) } };
    }),
  );

  const foreignKeys = groupByOwner(
    parts.foreignKeys.map(({ owner, ...value }) => ({ owner, value })),
  );

  return parts.relations.map((row) => {
    return {
      ...row,
      kind: RELATION_KINDS[row.kind] ?? "table",
      viewDefinition: viewDefinitions.get(row.oid) ?? null,
      inheritors: inheritors.get(row.oid) ?? [],
      insteadOf: insteadOf.get(row.oid) ?? [],
      insertRules: insertRules.get(row.oid) ?? [],
      columns: columns.get(row.oid) ?? [],
      keyIndexes: keyIndexes.get(row.oid) ?? [],
      foreignKeys: foreignKeys.get(row.oid) ?? [],
    };
  });
}

export async function loadSnapshot(
  sql: Sql,
  options: { readonly checkUnions: boolean },
): Promise<CatalogSnapshot> {
  const { snapshot } = await readCatalogWithVersion(sql, options);
  return snapshot;
}

export async function readCatalogVersion(sql: Sql, known: CatalogVersion): Promise<CatalogVersion> {
  const statement = buildVersionStatement(known.transactions);
  const [{ transactions, checksum }] = await sql.unsafe<CatalogVersionRow[]>(statement);
  return { transactions, checksum: checksum ?? known.checksum };
}

function buildVersionStatement(knownTransactions: string | null): string {
  const known = knownTransactions === null ? "NULL" : quoteLiteral(knownTransactions);

  return `
SELECT
  transactions,
  CASE WHEN pg_catalog.texteq(transactions, ${known}) THEN NULL ELSE (${CHECKSUM_STATEMENT}) END AS checksum
FROM (${TRANSACTIONS_STATEMENT}) server`;
}

function groupByOwner<Value>(values: readonly OwnedValue<Value>[]): Map<Oid, Value[]> {
  const groups = Map.groupBy(values, ({ owner }) => owner);

  return new Map([...groups].map(([owner, group]) => [owner, group.map(({ value }) => value)]));
}

function toNumbers(vector: string): number[] {
  return vector === "" ? [] : vector.split(" ").map(Number);
}

function hashRows(rows: unknown): string {
  return createHash("md5").update(JSON.stringify(rows)).digest("hex");
}

function toSearchPath(schemas: string | string[]): string[] {
  if (typeof schemas !== "string") {
    return schemas;
  }

  return [...schemas.slice(1, -1).matchAll(/"((?:[^"\\]|\\.)*)"|[^,]+/g)].map(
    ([element, quoted]) => quoted?.replaceAll(/\\(.)/g, "$1") ?? element,
  );
}

function buildFunctions({ rows, printed }: BuildFunctionsOptions): FunctionRow[] {
  const atomicBodies = toValuesByOwner(printed.atomicBodies);
  const argDefaults = toValuesByOwner(printed.argDefaults);

  return rows.map((row) => {
    const body = row.body && {
      row: row.body,
      sql: atomicBodies.get(row.oid)?.replace(ATOMIC_WRAPPER, "$1") ?? row.body.sql,
      argDefaults: argDefaults.get(row.oid) ?? null,
    };

    return { ...row, argTypes: toNumbers(row.argTypes), body: body && toFunctionBody(body) };
  });
}

const ATOMIC_WRAPPER = /^BEGIN ATOMIC(.*)END$/s;

function toValuesByOwner<Value>(values: readonly OwnedValue<Value>[]): Map<Oid, Value> {
  return new Map(values.map(({ owner, value }) => [owner, value]));
}

function toFunctionBody({ row, sql, argDefaults }: ToFunctionBodyOptions): FunctionBody | null {
  const body = { ...row, sql, argDefaults };

  if (body.searchPath === null) {
    return { ...body, searchPath: null };
  }

  const searchPath = splitIdentifierList(body.searchPath);
  return searchPath && { ...body, searchPath };
}

function splitIdentifierList(text: string): string[] | null {
  if (text.trim() === "") {
    return [];
  }

  const pattern =
    /\s*(?:"(?<quoted>(?:[^"]|"")*)"|(?<unquoted>[^\s,"][^\s,]*))\s*(?<separator>,|$)/gy;

  const names = [...text.matchAll(pattern)].map(({ groups = {} }) => groups);

  if (names.at(-1)?.separator !== "") {
    return null;
  }

  return names.map(({ quoted, unquoted = "" }) => {
    return (
      quoted?.replaceAll('""', '"') ??
      unquoted.replaceAll(/[A-Z]+/g, (letters) => letters.toLowerCase())
    );
  });
}

function toCatalogType(row: TypeRow, enumLabels: readonly string[]): CatalogType {
  const kind = TYPE_KINDS.find(([initial]) => initial === row.kind) ?? "base";
  return { ...row, kind, enumLabels };
}

const TYPE_KINDS = [
  "base",
  "composite",
  "domain",
  "enum",
  "pseudo",
  "range",
  "multirange",
] as const;

const RELATION_KINDS: Readonly<Record<string, CatalogRelation["kind"]>> = {
  r: "table",
  p: "partitioned",
  v: "view",
  m: "materialized-view",
  f: "foreign",
  S: "sequence",
  c: "composite",
};

const RELATION_KIND_LIST = "('r', 'p', 'v', 'm', 'f', 'S', 'c')";

const ENFORCED = "NATURAL JOIN (VALUES (true)) enforced (conenforced)";

const ONE_SNAPSHOT_STATEMENT = "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY";

const SERVER_STATEMENT = `
SELECT
  pg_catalog.current_setting('server_version_num') AS "serverVersion",
  pg_catalog.current_schemas(true) AS "searchPath",
  pg_catalog.current_setting('search_path') AS "searchPathSetting",
  current_user AS "user"`;

const VIEW_DEFINITIONS_STATEMENT = `
SELECT c.oid AS owner, pg_catalog.pg_get_viewdef(c.oid) AS value
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON pg_catalog.oideq(n.oid, c.relnamespace)
WHERE (
    pg_catalog.chareq(c.relkind, 'v'::pg_catalog."char")
    OR pg_catalog.chareq(c.relkind, 'm'::pg_catalog."char")
  )
  AND pg_catalog.namene(n.nspname, 'pg_catalog'::pg_catalog.name)
  AND pg_catalog.namene(n.nspname, 'information_schema'::pg_catalog.name)
ORDER BY c.oid`;

const GENERATIONS_STATEMENT = `
SELECT d.adrelid AS owner, d.adnum AS column, pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS value
FROM pg_catalog.pg_attrdef d
JOIN pg_catalog.pg_attribute a
  ON pg_catalog.oideq(a.attrelid, d.adrelid) AND pg_catalog.int2eq(a.attnum, d.adnum)
WHERE pg_catalog.charne(a.attgenerated, ''::pg_catalog."char")
ORDER BY d.adrelid, d.adnum`;

const ATOMIC_BODIES_STATEMENT = `
SELECT p.oid AS owner, pg_catalog.pg_get_function_sqlbody(p.oid) AS value
FROM pg_catalog.pg_proc p
WHERE p.proretset AND p.prosqlbody IS NOT NULL
ORDER BY p.oid`;

const ARG_DEFAULTS_STATEMENT = `
SELECT p.oid AS owner, pg_catalog.pg_get_expr(p.proargdefaults, '0'::pg_catalog.oid) AS value
FROM pg_catalog.pg_proc p
WHERE p.proretset AND p.proargdefaults IS NOT NULL
ORDER BY p.oid`;

const CATALOG_SEARCH_PATH_STATEMENT = `
SELECT pg_catalog.set_config(
  'search_path',
  pg_catalog.textcat('pg_catalog, ', pg_catalog.current_setting('search_path')),
  true
)`;

const TYPES_STATEMENT = `
SELECT
  t.oid,
  n.nspname AS schema,
  t.typname AS name,
  t.typtype::text AS kind,
  COALESCE(r.rngsubtype, t.typelem) AS element,
  t.typcategory::text AS category,
  t.typispreferred AS preferred,
  t.typbasetype AS "domainBase",
  t.typnotnull AS "domainNotNull",
  t.typdefaultbin IS NOT NULL OR t.typdefault IS NOT NULL AS "domainHasDefault",
  t.typrelid AS relation
FROM pg_type t
JOIN pg_namespace n ON n.oid = t.typnamespace
LEFT JOIN pg_range r ON t.oid IN (r.rngtypid, r.rngmultitypid)
ORDER BY t.oid`;

const ENUM_LABELS_STATEMENT = `
SELECT e.enumtypid AS owner, e.enumlabel AS value
FROM pg_enum e
ORDER BY e.enumtypid, e.enumsortorder`;

const RELATIONS_STATEMENT = `
SELECT
  c.oid,
  n.nspname AS schema,
  c.relname AS name,
  c.relkind::text AS kind,
  EXISTS (
    SELECT 1 FROM pg_trigger tg
    WHERE (tg.tgrelid = c.oid OR (c.relkind = 'p' AND tg.tgrelid IN (SELECT relid::oid FROM pg_partition_tree(c.oid::regclass))))
      AND NOT tg.tgisinternal AND tg.tgenabled <> 'D' AND (tg.tgtype & int2 '7') = int2 '7'
  ) AS "beforeInsertRowTrigger",
  EXISTS (
    SELECT 1 FROM pg_trigger tg
    WHERE tg.tgrelid = c.oid AND NOT tg.tgisinternal AND tg.tgenabled <> 'D' AND (tg.tgtype & int2 '19') = int2 '19'
  ) AS "beforeUpdateRowTrigger",
  'check_option=cascaded' = ANY(COALESCE(c.reloptions, '{}')) AS "cascadedCheckOption"
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ${RELATION_KIND_LIST}
ORDER BY c.oid`;

const INHERITORS_STATEMENT = `
WITH RECURSIVE below (owner, value) AS (
  SELECT i.inhparent, i.inhrelid FROM pg_inherits i
  UNION
  SELECT b.owner, i.inhrelid FROM pg_inherits i JOIN below b ON i.inhparent = b.value
)
SELECT owner, value FROM below
ORDER BY owner, value`;

const INSTEAD_OF_STATEMENT = `
SELECT r.ev_class AS owner, CASE r.ev_type WHEN '2' THEN 'update' WHEN '3' THEN 'insert' ELSE 'delete' END AS value
FROM pg_rewrite r
WHERE r.is_instead AND r.ev_type <> '1' AND r.ev_enabled IN ('O', 'A')
UNION
SELECT tg.tgrelid, e.kind
FROM pg_trigger tg, (VALUES (int2 '4', 'insert'), (int2 '8', 'delete'), (int2 '16', 'update')) e (bit, kind)
WHERE (tg.tgtype & int2 '64') <> int2 '0' AND (tg.tgtype & e.bit) <> int2 '0'
ORDER BY 1, 2`;

const INSERT_RULES_STATEMENT = `
SELECT r.ev_class AS owner, pg_get_ruledef(r.oid) AS value
FROM pg_rewrite r
WHERE r.ev_type = '3' AND r.ev_enabled IN ('O', 'A')
ORDER BY r.ev_class, r.rulename`;

const COLUMNS_STATEMENT = `
SELECT
  a.attrelid AS owner,
  a.attnum AS number,
  a.attname AS name,
  a.atttypid AS "typeOid",
  CASE
    WHEN NOT a.attnotnull AND EXISTS (
      SELECT 1 FROM pg_constraint k ${ENFORCED}
      WHERE k.conrelid = a.attrelid AND k.contype = 'c' AND k.conkey[1] = a.attnum AND k.conkey[2] IS NULL
        AND pg_get_constraintdef(k.oid) = 'CHECK ((' || quote_ident(a.attname::text) || ' IS NOT NULL))'
    ) THEN 'checked'
    WHEN NOT a.attnotnull THEN 'none'
    WHEN EXISTS (
      SELECT 1 FROM pg_constraint k
      WHERE k.conrelid = a.attrelid AND k.contype = 'n' AND k.conkey[1] = a.attnum AND k.conkey[2] IS NULL
        AND NOT k.convalidated
    ) THEN 'not-valid'
    ELSE 'enforced'
  END AS "notNull",
  CASE WHEN NOT a.atthasdef THEN 'none'
    WHEN pg_get_expr(d.adbin, d.adrelid) ~ '^NULL::[^()]*(\\([0-9,]+\\)[^()]*)?$' THEN 'null' ELSE 'expression' END AS default,
  a.attidentity::text AS identity,
  a.attgenerated::text AS generated
FROM pg_attribute a
JOIN pg_class c ON c.oid = a.attrelid
LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
WHERE c.relkind IN ${RELATION_KIND_LIST} AND a.attnum > int2 '0' AND NOT a.attisdropped
ORDER BY a.attrelid, a.attnum`;

const KEY_INDEXES_STATEMENT = `
SELECT
  i.indrelid AS owner,
  ic.relname AS name,
  CASE WHEN NOT i.indisexclusion THEN 'unique' WHEN i.indisunique THEN 'temporal' ELSE 'exclusion' END AS kind,
  i.indisprimary AS primary,
  NOT i.indimmediate AS deferrable,
  i.indkey AS keys,
  i.indnkeyatts AS "keyCount",
  pg_get_expr(i.indpred, i.indrelid) AS predicate
FROM pg_index i
JOIN pg_class ic ON ic.oid = i.indexrelid
WHERE (i.indisunique OR i.indisexclusion) AND i.indisvalid
ORDER BY i.indrelid, ic.relname`;

const FOREIGN_KEYS_STATEMENT = `
SELECT
  k.conrelid AS owner,
  k.conkey[1] AS column,
  k.confrelid AS references,
  k.confkey[1] AS "referencedColumn"
FROM pg_constraint k ${ENFORCED}
JOIN pg_class c ON c.oid = k.conrelid
JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
JOIN pg_class r ON r.oid = k.confrelid
WHERE k.contype = 'f' AND k.conkey[2] IS NULL AND a.attnotnull
  AND k.convalidated AND NOT k.condeferrable
  AND NOT c.relrowsecurity AND NOT r.relrowsecurity AND (c.relkind = 'p' OR NOT c.relhassubclass)
ORDER BY k.conrelid, k.conname`;

const CHECKS_STATEMENT = `
SELECT
  k.conrelid AS relation,
  COALESCE(k.conkey[1], int2 '0')::int4 AS column,
  k.contypid AS domain,
  pg_get_constraintdef(k.oid) AS definition
FROM pg_constraint k ${ENFORCED}
WHERE k.contype = 'c' AND k.convalidated AND NOT k.connoinherit
  AND ((k.conrelid <> oid '0' AND k.conkey[1] IS NOT NULL AND k.conkey[2] IS NULL) OR k.contypid <> oid '0')
  AND NOT EXISTS (
    SELECT 1 FROM pg_attribute a JOIN pg_collation l ON l.oid = a.attcollation
    WHERE a.attrelid = k.conrelid AND a.attnum = k.conkey[1] AND NOT l.collisdeterministic
  )
  AND NOT EXISTS (
    SELECT 1 FROM pg_type d JOIN pg_type b ON b.oid = d.typbasetype JOIN pg_collation l ON l.oid = b.typcollation
    WHERE d.oid = k.contypid AND NOT l.collisdeterministic
  )
ORDER BY k.conrelid, k.contypid, k.conkey[1], k.conname`;

const TRANSACTIONS_STATEMENT = `
SELECT CASE WHEN NOT pg_catalog.pg_is_in_recovery() THEN pg_catalog.textcat(
  pg_catalog.textin(pg_catalog.timestamptz_out(pg_catalog.pg_postmaster_start_time())),
  pg_catalog.textin(pg_catalog.txid_snapshot_out(pg_catalog.txid_current_snapshot()))
) END AS transactions`;

const ROLES_CHECKSUM_STATEMENT = `
SELECT pg_catalog.md5(pg_catalog.string_agg(pg_catalog.concat(r.rolname, r.rolsuper, r.rolinherit), ',' ORDER BY r.oid))
FROM pg_catalog.pg_roles r
LEFT JOIN (SELECT DISTINCT p.proowner FROM pg_catalog.pg_proc p WHERE p.prosecdef) definer
  ON pg_catalog.oideq(definer.proowner, r.oid)
WHERE definer.proowner IS NOT NULL OR pg_catalog.nameeq(r.rolname, current_user)`;

const CHECKSUM_STATEMENT = `
SELECT pg_catalog.concat(
  pg_catalog.count(*),
  pg_catalog.sum(pg_catalog.int8in(pg_catalog.xidout(xmin))),
  (${ROLES_CHECKSUM_STATEMENT})
) AS checksum
FROM (
  SELECT xmin FROM pg_catalog.pg_type
  UNION ALL SELECT xmin FROM pg_catalog.pg_namespace
  UNION ALL SELECT xmin FROM pg_catalog.pg_enum
  UNION ALL SELECT xmin FROM pg_catalog.pg_class
  UNION ALL SELECT xmin FROM pg_catalog.pg_inherits
  UNION ALL SELECT xmin FROM pg_catalog.pg_trigger
  UNION ALL SELECT xmin FROM pg_catalog.pg_rewrite
  UNION ALL SELECT xmin FROM pg_catalog.pg_attribute
  UNION ALL SELECT xmin FROM pg_catalog.pg_attrdef
  UNION ALL SELECT xmin FROM pg_catalog.pg_constraint
  UNION ALL SELECT xmin FROM pg_catalog.pg_index
  UNION ALL SELECT xmin FROM pg_catalog.pg_proc
  UNION ALL SELECT xmin FROM pg_catalog.pg_operator
  UNION ALL SELECT xmin FROM pg_catalog.pg_extension
  UNION ALL SELECT d.xmin
    FROM pg_catalog.pg_depend d
    WHERE d.deptype = 'e'
      AND d.refclassid = 'pg_catalog.pg_extension'::regclass::oid
      AND (
        d.classid = 'pg_catalog.pg_proc'::regclass::oid
        OR d.classid = 'pg_catalog.pg_operator'::regclass::oid
      )
  UNION ALL SELECT xmin FROM pg_catalog.pg_cast
  UNION ALL SELECT xmin FROM pg_catalog.pg_auth_members
) catalog`;

const FUNCTIONS_STATEMENT = `
SELECT
  p.proname AS name,
  n.nspname AS schema,
  p.oid,
  p.proargtypes AS "argTypes",
  p.prorettype AS "resultType",
  p.provariadic AS "variadicType",
  p.pronargdefaults AS "defaultCount",
  p.proretset AS "returnsSet",
  p.provolatile = 'v' AS volatile,
  e.extname AS extension,
  CASE WHEN p.proretset AND l.lanname = 'sql' AND n.nspname NOT IN ('pg_catalog', 'information_schema')
    AND (p.proconfig IS NULL OR (p.proconfig[1] = path.setting AND p.proconfig[2] IS NULL))
  THEN pg_catalog.json_build_object(
    'sql', p.prosrc,
    'atomic', p.prosqlbody IS NOT NULL,
    'strict', p.proisstrict,
    'argNames', COALESCE((
      SELECT pg_catalog.json_agg(COALESCE(a.name, '') ORDER BY a.number)
      FROM ROWS FROM (pg_catalog.unnest(p.proargnames), pg_catalog.unnest(p.proargmodes)) WITH ORDINALITY AS a (name, mode, number)
      WHERE COALESCE(a.mode, 'i') IN ('i', 'b', 'v')
    ), '[]'::json),
    'resultColumns', COALESCE(
      (SELECT pg_catalog.json_agg(a.name ORDER BY a.number)
        FROM ROWS FROM (pg_catalog.unnest(p.proargnames), pg_catalog.unnest(p.proargmodes)) WITH ORDINALITY AS a (name, mode, number)
        WHERE a.mode IN ('o', 'b', 't')),
      (SELECT pg_catalog.json_agg(a.attname ORDER BY a.attnum)
        FROM pg_type t JOIN pg_attribute a ON a.attrelid = t.typrelid
        WHERE t.oid = p.prorettype AND a.attnum > int2 '0' AND NOT a.attisdropped)
    ),
    'resultTypes', COALESCE(
      (SELECT pg_catalog.json_agg(a.type::int8 ORDER BY a.number)
        FROM ROWS FROM (pg_catalog.unnest(p.proallargtypes), pg_catalog.unnest(p.proargmodes)) WITH ORDINALITY AS a (type, mode, number)
        WHERE a.mode IN ('o', 'b', 't')),
      (SELECT pg_catalog.json_agg(a.atttypid::int8 ORDER BY a.attnum)
        FROM pg_type t JOIN pg_attribute a ON a.attrelid = t.typrelid
        WHERE t.oid = p.prorettype AND a.attnum > int2 '0' AND NOT a.attisdropped),
      pg_catalog.json_build_array(p.prorettype::int8)
    ),
    'searchPath', substr(path.setting, 13),
    'definer', CASE WHEN p.prosecdef THEN pg_catalog.pg_get_userbyid(p.proowner) END
  ) END AS body
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
JOIN pg_language l ON l.oid = p.prolang
LEFT JOIN LATERAL (
  SELECT c.setting FROM pg_catalog.unnest(p.proconfig) c (setting)
  WHERE c.setting LIKE 'search\\_path=%'
) path ON true
LEFT JOIN pg_depend d
  ON d.classid = 'pg_catalog.pg_proc'::regclass::oid AND d.objid = p.oid AND d.deptype = 'e'
LEFT JOIN pg_extension e ON e.oid = d.refobjid
ORDER BY p.oid`;

const OPERATORS_STATEMENT = `
SELECT
  o.oprname AS name,
  n.nspname AS schema,
  o.oid,
  o.oprleft AS "leftType",
  o.oprright AS "rightType",
  o.oprresult AS "resultType",
  COALESCE(p.provolatile = 'v', false) AS volatile,
  COALESCE(p.provolatile = 'i', false) AS immutable,
  COALESCE(p.proisstrict, false) AS strict,
  operator_extension.extname AS extension,
  p.proname AS "procedureName",
  p.prosrc AS "procedureSource",
  procedure_language.lanname AS "procedureLanguage",
  procedure_extension.extname AS "procedureExtension"
FROM pg_operator o
JOIN pg_namespace n ON n.oid = o.oprnamespace
LEFT JOIN pg_proc p ON p.oid = o.oprcode
LEFT JOIN pg_language procedure_language ON procedure_language.oid = p.prolang
LEFT JOIN pg_depend operator_dependency
  ON operator_dependency.classid = 'pg_catalog.pg_operator'::regclass::oid
    AND operator_dependency.objid = o.oid AND operator_dependency.deptype = 'e'
    AND operator_dependency.refclassid = 'pg_catalog.pg_extension'::regclass::oid
LEFT JOIN pg_extension operator_extension ON operator_extension.oid = operator_dependency.refobjid
LEFT JOIN pg_depend procedure_dependency
  ON procedure_dependency.classid = 'pg_catalog.pg_proc'::regclass::oid
    AND procedure_dependency.objid = p.oid AND procedure_dependency.deptype = 'e'
    AND procedure_dependency.refclassid = 'pg_catalog.pg_extension'::regclass::oid
LEFT JOIN pg_extension procedure_extension ON procedure_extension.oid = procedure_dependency.refobjid
ORDER BY o.oid`;

const CASTS_STATEMENT = `
SELECT
  c.castsource AS "sourceType",
  c.casttarget AS "targetType",
  c.castcontext::text AS context,
  c.castmethod::text AS method,
  c.oid,
  c.castfunc AS "functionOid",
  COALESCE(p.proisstrict, true) AS strict
FROM pg_cast c
LEFT JOIN pg_proc p ON p.oid = c.castfunc
ORDER BY c.castsource, c.casttarget`;

const HIDDEN_SCHEMAS_STATEMENT = `
SELECT r.rolname AS role, s.nspname AS schema
FROM pg_roles r CROSS JOIN pg_namespace s
WHERE (r.rolname = current_user OR r.oid IN (SELECT p.proowner FROM pg_proc p WHERE p.prosecdef))
  AND NOT has_schema_privilege(r.oid, s.oid, 'USAGE')
ORDER BY r.rolname, s.nspname`;
