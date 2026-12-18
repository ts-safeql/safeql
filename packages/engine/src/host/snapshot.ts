import { createHash } from "node:crypto";
import type { Sql } from "postgres";
import {
  buildRelationKey,
  type CastRow,
  type CatalogCheck,
  type CatalogForeignKey,
  type CatalogKeyIndex,
  type CatalogRelation,
  type CatalogRelationColumn,
  type CatalogSnapshot,
  type CatalogType,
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
  readonly enumLabels: readonly string[];
}

interface RelationRow {
  readonly oid: Oid;
  readonly schema: string;
  readonly name: string;
  readonly kind: string;
  readonly inheritors: readonly Oid[];
  readonly beforeInsertRowTrigger: boolean;
  readonly beforeUpdateRowTrigger: boolean;
  readonly insteadOf: readonly StatementKind[];
  readonly insertRules: readonly string[];
  readonly columns: readonly CatalogRelationColumn[];
  readonly keyIndexes: readonly CatalogKeyIndex[];
  readonly foreignKeys: readonly CatalogForeignKey[];
  readonly viewDefinition: string | null;
  readonly cascadedCheckOption: boolean;
}

interface ServerRow {
  serverVersion: string;
  searchPath: string | string[];
  user: string;
}

type CatalogVersion = Readonly<{ transactions: string | null; checksum: string }>;
type CatalogVersionRow = Readonly<{ transactions: string | null; checksum: string | null }>;

export interface LoadedCatalog {
  readonly snapshot: CatalogSnapshot;
  version: CatalogVersion;
}

type CatalogRows = [
  setTransaction: never[],
  version: [CatalogVersion],
  types: TypeRow[],
  relations: RelationRow[],
  server: [ServerRow],
  functions: FunctionRow[],
  operators: OperatorRow[],
  casts: CastRow[],
  checks?: CatalogCheck[],
];

export async function readCatalogWithVersion(
  sql: Sql,
  options: { readonly checkUnions: boolean },
): Promise<LoadedCatalog> {
  const statements = [
    ONE_SNAPSHOT_STATEMENT,
    buildVersionStatement(null),
    TYPES_STATEMENT,
    RELATIONS_STATEMENT,
    SERVER_STATEMENT,
    FUNCTIONS_STATEMENT,
    OPERATORS_STATEMENT,
    CASTS_STATEMENT,
    ...(options.checkUnions ? [CHECKS_STATEMENT] : []),
  ];

  const [, [version], types, rows, [server], functions, operators, casts, checks = []] = await sql
    .unsafe<CatalogRows>(statements.join(";\n"))
    .simple();

  const relations = rows.map((row) => ({ ...row, kind: RELATION_KINDS[row.kind] ?? "table" }));

  const snapshot: CatalogSnapshot = {
    fingerprint: hashRows([
      version.checksum,
      server,
      types,
      rows,
      checks,
      functions,
      operators,
      casts,
    ]),
    serverVersion: Number(server.serverVersion),
    searchPath: toSearchPath(server.searchPath),
    relations: new Map(relations.map((relation) => [relation.oid, relation])),
    relationsByName: new Map(
      relations.map(({ schema, name, oid }) => [buildRelationKey(schema, name), oid]),
    ),
    types: new Map(types.map((row) => [row.oid, toCatalogType(row)])),
    checks: [...checks],
    functions: [...functions],
    operators: [...operators],
    casts: [...casts],
  };

  return { snapshot, version };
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
  CASE WHEN transactions = ${known} THEN NULL ELSE (${CHECKSUM_STATEMENT}) END AS checksum
FROM (${TRANSACTIONS_STATEMENT}) server`;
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

function toCatalogType(row: TypeRow): CatalogType {
  return { ...row, kind: TYPE_KINDS.find(([initial]) => initial === row.kind) ?? "base" };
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
  t.typrelid AS relation,
  COALESCE(e.labels, '[]'::json) AS "enumLabels"
FROM pg_type t
JOIN pg_namespace n ON n.oid = t.typnamespace
LEFT JOIN pg_range r ON t.oid IN (r.rngtypid, r.rngmultitypid)
LEFT JOIN (
  SELECT enumtypid, json_agg(enumlabel ORDER BY enumsortorder) AS labels
  FROM pg_enum
  GROUP BY enumtypid
) e ON e.enumtypid = t.oid
ORDER BY t.oid`;

const RELATIONS_STATEMENT = `
SELECT
  c.oid,
  n.nspname AS schema,
  c.relname AS name,
  c.relkind::text AS kind,
  COALESCE((
    WITH RECURSIVE below AS (
      SELECT i.inhrelid FROM pg_inherits i WHERE i.inhparent = c.oid
      UNION
      SELECT i.inhrelid FROM pg_inherits i JOIN below b ON i.inhparent = b.inhrelid
    )
    SELECT json_agg(b.inhrelid::int8 ORDER BY b.inhrelid) FROM below b
  ), '[]'::json) AS inheritors,
  EXISTS (
    SELECT 1 FROM pg_trigger tg
    WHERE (tg.tgrelid = c.oid OR (c.relkind = 'p' AND tg.tgrelid IN (SELECT relid FROM pg_partition_tree(c.oid))))
      AND NOT tg.tgisinternal AND tg.tgenabled <> 'D' AND (tg.tgtype & 7) = 7
  ) AS "beforeInsertRowTrigger",
  EXISTS (
    SELECT 1 FROM pg_trigger tg
    WHERE tg.tgrelid = c.oid AND NOT tg.tgisinternal AND tg.tgenabled <> 'D' AND (tg.tgtype & 19) = 19
  ) AS "beforeUpdateRowTrigger",
  to_json(ARRAY(SELECT CASE r.ev_type WHEN '2' THEN 'update' WHEN '3' THEN 'insert' ELSE 'delete' END
    FROM pg_rewrite r
    WHERE r.ev_class = c.oid AND r.is_instead AND r.ev_type <> '1' AND r.ev_enabled IN ('O', 'A')
    UNION SELECT e.kind FROM pg_trigger tg, (VALUES (4, 'insert'), (8, 'delete'), (16, 'update')) e (bit, kind)
    WHERE tg.tgrelid = c.oid AND (tg.tgtype & 64) <> 0 AND (tg.tgtype & e.bit) <> 0 ORDER BY 1)) AS "insteadOf",
  to_json(ARRAY(SELECT pg_get_ruledef(r.oid) FROM pg_rewrite r
    WHERE r.ev_class = c.oid AND r.ev_type = '3' AND r.ev_enabled IN ('O', 'A') ORDER BY r.rulename)) AS "insertRules",
  COALESCE((
    SELECT json_agg(json_build_object(
      'number', a.attnum,
      'name', a.attname,
      'typeOid', a.atttypid::int8,
      'notNull', CASE
        WHEN NOT a.attnotnull AND EXISTS (
          SELECT 1 FROM pg_constraint k
          WHERE k.conrelid = a.attrelid AND k.contype = 'c' AND k.conkey = ARRAY[a.attnum]
            AND COALESCE((to_jsonb(k) ->> 'conenforced')::bool, true)
            AND pg_get_constraintdef(k.oid) = format('CHECK ((%s IS NOT NULL))', quote_ident(a.attname))
        ) THEN 'checked'
        WHEN NOT a.attnotnull THEN 'none'
        WHEN EXISTS (
          SELECT 1 FROM pg_constraint k
          WHERE k.conrelid = a.attrelid AND k.contype = 'n' AND k.conkey = ARRAY[a.attnum] AND NOT k.convalidated
        ) THEN 'not-valid'
        ELSE 'enforced'
      END,
      'default', CASE WHEN NOT a.atthasdef THEN 'none'
        WHEN pg_get_expr(d.adbin, d.adrelid) ~ '^NULL::[^()]*(\\([0-9,]+\\)[^()]*)?$' THEN 'null' ELSE 'expression' END,
      'identity', a.attidentity::text,
      'generated', a.attgenerated::text,
      'generation', CASE WHEN a.attgenerated <> '' THEN pg_get_expr(d.adbin, d.adrelid) END
    ) ORDER BY a.attnum)
    FROM pg_attribute a
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  ), '[]'::json) AS columns,
  COALESCE((
    SELECT json_agg(json_build_object(
      'name', ic.relname,
      'kind', CASE WHEN NOT i.indisexclusion THEN 'unique' WHEN i.indisunique THEN 'temporal' ELSE 'exclusion' END,
      'primary', i.indisprimary,
      'deferrable', NOT i.indimmediate,
      'keyColumns', (i.indkey::int2[])[0:i.indnkeyatts - 1],
      'predicate', pg_get_expr(i.indpred, i.indrelid)
    ) ORDER BY ic.relname)
    FROM pg_index i
    JOIN pg_class ic ON ic.oid = i.indexrelid
    WHERE i.indrelid = c.oid AND (i.indisunique OR i.indisexclusion) AND i.indisvalid
  ), '[]'::json) AS "keyIndexes",
  COALESCE((
    SELECT json_agg(json_build_object(
      'column', k.conkey[1], 'references', k.confrelid::int8, 'referencedColumn', k.confkey[1]
    ) ORDER BY k.conname)
    FROM pg_constraint k
    JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
    JOIN pg_class r ON r.oid = k.confrelid
    WHERE k.conrelid = c.oid AND k.contype = 'f' AND k.conkey[2] IS NULL AND a.attnotnull
      AND k.convalidated AND NOT k.condeferrable AND COALESCE((to_jsonb(k) ->> 'conenforced')::bool, true)
      AND NOT c.relrowsecurity AND NOT r.relrowsecurity AND (c.relkind = 'p' OR NOT c.relhassubclass)
  ), '[]'::json) AS "foreignKeys",
  CASE WHEN c.relkind IN ('v', 'm') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
    THEN pg_get_viewdef(c.oid) END AS "viewDefinition",
  'check_option=cascaded' = ANY(COALESCE(c.reloptions, '{}')) AS "cascadedCheckOption"
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S', 'c')
ORDER BY c.oid`;

const CHECKS_STATEMENT = `
SELECT
  k.conrelid AS relation,
  COALESCE(k.conkey[1], 0)::int AS column,
  k.contypid AS domain,
  pg_get_constraintdef(k.oid) AS definition
FROM pg_constraint k
WHERE k.contype = 'c' AND k.convalidated AND NOT k.connoinherit
  AND COALESCE((to_jsonb(k) ->> 'conenforced')::bool, true)
  AND ((k.conrelid <> 0 AND k.conkey[1] IS NOT NULL AND k.conkey[2] IS NULL) OR k.contypid <> 0)
  AND NOT EXISTS (
    SELECT 1 FROM pg_attribute a JOIN pg_collation l ON l.oid = a.attcollation
    WHERE a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
      AND NOT COALESCE((to_jsonb(l) ->> 'collisdeterministic')::bool, true)
  )
ORDER BY k.conrelid, k.contypid, k.conkey[1], k.conname`;

const SERVER_STATEMENT = `
SELECT
  current_setting('server_version_num') AS "serverVersion",
  pg_catalog.current_schemas(true) AS "searchPath",
  current_user AS "user"`;

const ONE_SNAPSHOT_STATEMENT = "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY";

const TRANSACTIONS_STATEMENT = `
SELECT CASE WHEN NOT pg_catalog.pg_is_in_recovery() THEN pg_catalog.concat(
  pg_catalog.pg_postmaster_start_time(), ' ', pg_catalog.txid_current_snapshot()
) END AS transactions`;

const CHECKSUM_STATEMENT = `
SELECT count(*) || ':' || sum(xmin::text::int8) AS checksum
FROM (
  SELECT xmin FROM pg_type
  UNION ALL SELECT xmin FROM pg_namespace
  UNION ALL SELECT xmin FROM pg_enum
  UNION ALL SELECT xmin FROM pg_class
  UNION ALL SELECT xmin FROM pg_inherits
  UNION ALL SELECT xmin FROM pg_trigger
  UNION ALL SELECT xmin FROM pg_rewrite
  UNION ALL SELECT xmin FROM pg_attribute
  UNION ALL SELECT xmin FROM pg_attrdef
  UNION ALL SELECT xmin FROM pg_constraint
  UNION ALL SELECT xmin FROM pg_index
  UNION ALL SELECT xmin FROM pg_proc
  UNION ALL SELECT xmin FROM pg_operator
  UNION ALL SELECT xmin FROM pg_cast
) catalog`;

const FUNCTIONS_STATEMENT = `
SELECT
  p.proname AS name,
  n.nspname AS schema,
  p.oid,
  pg_catalog.to_json(p.proargtypes::pg_catalog.oid[]::pg_catalog.int8[]) AS "argTypes",
  p.prorettype AS "resultType",
  p.provariadic AS "variadicType",
  p.pronargdefaults AS "defaultCount",
  p.proretset AS "returnsSet",
  e.extname AS extension
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
LEFT JOIN pg_depend d
  ON d.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.objid = p.oid AND d.deptype = 'e'
LEFT JOIN pg_extension e ON e.oid = d.refobjid
ORDER BY p.oid`;

const OPERATORS_STATEMENT = `
SELECT
  o.oprname AS name,
  n.nspname AS schema,
  o.oid,
  o.oprleft AS "leftType",
  o.oprright AS "rightType",
  o.oprresult AS "resultType"
FROM pg_operator o
JOIN pg_namespace n ON n.oid = o.oprnamespace
ORDER BY o.oid`;

const CASTS_STATEMENT = `
SELECT
  c.castsource AS "sourceType",
  c.casttarget AS "targetType",
  c.castcontext::text AS context,
  c.castmethod::text AS method,
  c.oid,
  c.castfunc AS "functionOid"
FROM pg_cast c
ORDER BY c.castsource, c.casttarget`;
