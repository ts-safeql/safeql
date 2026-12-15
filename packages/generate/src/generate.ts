import {
  defaultTypesMap,
  DuplicateColumnsError,
  getOrSetFromMapWithEnabled,
  groupBy,
  IdentiferCase,
  isPostgresError,
  PostgresError,
  QuerySourceMapEntry,
  toCase,
} from "@ts-safeql/shared";
import * as LibPgQueryAST from "@ts-safeql/sql-ast";
import { either } from "fp-ts";
import { createRequire } from "node:module";
import postgres from "postgres";
import { ASTDescribedColumn, ASTDescribedColumnType, getASTDescription } from "./ast-describe";
import { ColType } from "./utils/colTypes";
import { escapeStringLiteral } from "./utils/escape-string-literal";
import {
  FlattenedRelationWithJoins,
  isTableNullableDueToJoin,
} from "./utils/get-relations-with-joins";
import { isParsedInsertResult, validateInsertResult } from "./utils/validate-insert";

const parser = createRequire(import.meta.url)("libpg-query") as typeof import("libpg-query");

type JSToPostgresTypeMap = Record<string, unknown>;
type Sql = postgres.Sql<JSToPostgresTypeMap>;

export type ResolvedTarget =
  | { kind: "type"; value: string; type: string; base?: string }
  | { kind: "literal"; value: string; base: ResolvedTarget }
  | { kind: "union"; value: ResolvedTarget[] }
  | { kind: "array"; value: ResolvedTarget; syntax?: "array-type" | "type-reference" }
  | { kind: "object"; value: ResolvedTargetEntry[] };

export type ResolvedTargetEntry = [string, ResolvedTarget];

export type GenerateResult = {
  output: Extract<ResolvedTarget, { kind: "object" }> | null;
  unknownColumns: string[];
  stmt: postgres.Statement;
  query: { text: string; sourcemaps: QuerySourceMapEntry[] };
};
export type GenerateError = DuplicateColumnsError | PostgresError;

type CacheKey = string;
type OverrideValue = string | { parameter: string | { regex: string }; return: string };
type Overrides = {
  types: TypesMap;
  columns: Map<string, Map<string, string>>;
};

export interface GenerateParams {
  sql: Sql;
  query: { text: string; sourcemaps: QuerySourceMapEntry[] };
  cacheMetadata?: boolean;
  cacheKey: CacheKey;
  fieldTransform: IdentiferCase | undefined;
  overrides?: Partial<{
    types: Record<string, OverrideValue>;
    columns: Record<string, string>;
  }>;
}

type TypesMap = Map<string, { override: boolean; value: string }>;

type Cache = {
  base: Map<
    CacheKey,
    {
      pgTypes: PgTypesMap;
      pgCols: postgres.RowList<PgColRow[]>;
      pgEnums: PgEnumsMaps;
      pgColsByTableOidCache: Map<number, PgColRow[]>;
      pgColsBySchemaAndTableName: Map<string, Map<string, PgColRow[]>>;
      pgViewsBySchemaAndName: PgViewsBySchemaAndName;
      pgFnsByName: Map<string, PgFnRow[]>;
      pgAggregateNames: Set<string>;
      pgTypeExprMap: Map<string, Map<string, Map<string, string>>>;
    }
  >;
  overrides: {
    types: Map<string, TypesMap>;
    columns: Map<string, Map<string, Map<string, string>>>;
  };
  results: Map<CacheKey, Map<string, CachedQueryResult>>;
};

type CachedQueryResult = Pick<GenerateResult, "output" | "unknownColumns" | "stmt">;

const MAX_RESULT_CACHE_ENTRIES = 5_000;

function stableStringify(value: unknown): string {
  if (value === undefined) {
    return "undefined";
  }
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const entries = Object.entries(value)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, val]) => `${JSON.stringify(key)}:${stableStringify(val)}`);
  return `{${entries.join(",")}}`;
}

function getResultCacheForKey(cache: Cache, cacheKey: CacheKey): Map<string, CachedQueryResult> {
  let map = cache.results.get(cacheKey);
  if (map === undefined) {
    map = new Map();
    cache.results.set(cacheKey, map);
  }
  return map;
}

function getCachedResult(
  cache: Map<string, CachedQueryResult>,
  key: string,
): CachedQueryResult | undefined {
  const hit = cache.get(key);
  if (hit !== undefined) {
    setAsMostRecentlyUsed(cache, key, hit);
  }
  return hit;
}

function setAsMostRecentlyUsed<K, V>(cache: Map<K, V>, key: K, value: V): void {
  cache.delete(key);
  cache.set(key, value);
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
  }
  return value;
}

function setCachedResult(
  cache: Map<string, CachedQueryResult>,
  key: string,
  value: CachedQueryResult,
): void {
  setAsMostRecentlyUsed(cache, key, deepFreeze(value));
  if (cache.size > MAX_RESULT_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
}

function createEmptyCache(): Cache {
  return {
    base: new Map(),
    overrides: {
      types: new Map(),
      columns: new Map(),
    },
    results: new Map(),
  };
}

export function createGenerator() {
  const cache = createEmptyCache();

  return {
    generate: (params: GenerateParams) => generate(params, cache),
    dropCacheKey: (cacheKey: CacheKey) => {
      cache.base.delete(cacheKey);
      cache.results.delete(cacheKey);
    },
    clearCache: () => {
      cache.base.clear();
      cache.overrides.types.clear();
      cache.overrides.columns.clear();
      cache.results.clear();
    },
  };
}

type GenerateContext = {
  columns: ColumnAnalysisResult[];
  pgTypes: PgTypesMap;
  pgEnums: PgEnumsMaps;
  relationsWithJoins: FlattenedRelationWithJoins[];
  overrides: Overrides | undefined;
  pgColsBySchemaAndTableName: Map<string, Map<string, PgColRow[]>>;
  fieldTransform: IdentiferCase | undefined;
};

async function generate(
  params: GenerateParams,
  cache: Cache,
): Promise<either.Either<GenerateError, GenerateResult>> {
  const { sql, query, cacheKey, cacheMetadata = true } = params;

  const {
    pgColsByTableOidCache,
    pgColsBySchemaAndTableName,
    pgViewsBySchemaAndName,
    pgTypes,
    pgEnums,
    pgFnsByName,
    pgAggregateNames,
    pgTypeExprMap,
  } = await getOrSetFromMapWithEnabled({
    shouldCache: cacheMetadata,
    map: cache.base,
    key: cacheKey,
    value: () => getDatabaseMetadata(sql),
  });

  const typesMap = await resolveTypesMap({
    overrides: params.overrides,
    cache,
    shouldCache: cacheMetadata,
  });

  const overridenColumnTypesMap = await resolveColumnOverridesMap({
    overrides: params.overrides,
    cache,
    shouldCache: cacheMetadata,
  });

  const resultKey = stableStringify([
    params.fieldTransform ?? null,
    params.overrides ?? null,
    query.text,
  ]);
  const resultCache = cacheMetadata ? getResultCacheForKey(cache, cacheKey) : undefined;

  const cached = resultCache !== undefined ? getCachedResult(resultCache, resultKey) : undefined;
  if (cached !== undefined) {
    return either.right({ ...cached, query });
  }

  const cacheResult = (value: CachedQueryResult): CachedQueryResult => {
    if (resultCache !== undefined) {
      setCachedResult(resultCache, resultKey, value);
    }
    return value;
  };

  try {
    const [describeOutcome, parseOutcome] = await Promise.allSettled([
      sql.unsafe(query.text, [], { prepare: true }).describe(),
      parser.parse(query.text),
    ]);
    if (describeOutcome.status === "rejected") throw describeOutcome.reason;
    if (parseOutcome.status === "rejected") throw parseOutcome.reason;
    const result = describeOutcome.value;
    const parsed = parseOutcome.value;

    if (isParsedInsertResult(parsed)) {
      validateInsertResult(parsed, pgColsBySchemaAndTableName, query);
    }

    if (result.columns === undefined || result.columns === null || result.columns.length === 0) {
      return either.right({
        ...cacheResult({ output: null, unknownColumns: [], stmt: result }),
        query,
      });
    }

    const duplicateCols = result.columns.filter((col, index) =>
      result.columns.find((c, i) => c.name === col.name && i != index),
    );

    if (duplicateCols.length > 0) {
      const dupes = duplicateCols.map((col) => {
        const tableCols = pgColsByTableOidCache.get(col.table);
        const tableCol =
          col.number !== 0
            ? tableCols?.at(col.number - 1)
            : tableCols?.find((c) => c.colName === col.name);

        return {
          table: tableCol?.tableName,
          column: col.name,
          originalColumn: tableCol?.colName,
        };
      });

      const dupePosition = (() => {
        const match = query.text.search(new RegExp(`\\b${duplicateCols[0].name}\\b`));
        return (match > -1 ? match : query.text.search(/SELECT/i)) + 1;
      })();

      return either.left(
        DuplicateColumnsError.of({
          queryText: query.text,
          sourcemaps: query.sourcemaps,
          position: dupePosition,
          columns: dupes.map((x) => {
            return x.column !== x.originalColumn
              ? `${x.table}.${x.originalColumn} (alias: ${x.column})`
              : `${x.table}.${x.column}`;
          }),
        }),
      );
    }

    const astQueryDescription = getASTDescription({
      parsed: parsed,
      typesMap: typesMap,
      overridenColumnTypesMap: overridenColumnTypesMap,
      pgColsBySchemaAndTableName: pgColsBySchemaAndTableName,
      pgViewsBySchemaAndName: pgViewsBySchemaAndName,
      pgTypes: pgTypes,
      pgEnums: pgEnums,
      pgFns: pgFnsByName,
      pgAggregateNames,
      typeExprMap: pgTypeExprMap,
      fieldTransform: params.fieldTransform,
    });

    const columns = result.columns.map((col, position): ColumnAnalysisResult => {
      const introspected = pgColsByTableOidCache
        .get(col.table)
        ?.find((x) => x.colNum === col.number);

      const astDescribed = astQueryDescription.map.get(position);

      return {
        described: col,
        astDescribed: astDescribed,
        introspected: introspected,
        isNonNullableBasedOnAST: astQueryDescription.meta.nonNullableColumns.has(col.name),
      };
    });

    const context: GenerateContext = {
      columns,
      pgTypes,
      pgEnums,
      relationsWithJoins: astQueryDescription.meta.relations,
      overrides: {
        types: typesMap,
        columns: overridenColumnTypesMap,
      },
      pgColsBySchemaAndTableName,
      fieldTransform: params.fieldTransform,
    };

    return either.right({
      ...cacheResult({
        output: getTypedColumnEntries({ context }),
        unknownColumns: columns
          .filter((x) => x.astDescribed === undefined)
          .map((x) => x.described.name),
        stmt: result,
      }),
      query: query,
    });
  } catch (e) {
    if (isPostgresError(e)) {
      return either.left(
        PostgresError.of({
          queryText: query.text,
          sourcemaps: query.sourcemaps,
          message: e.message,
          line: e.line,
          position: e.position,
        }),
      );
    }

    throw e;
  }
}

function resolveTypesMap(params: {
  overrides: GenerateParams["overrides"];
  cache: Cache;
  shouldCache: boolean;
}): Promise<TypesMap> {
  return getOrSetFromMapWithEnabled({
    shouldCache: params.shouldCache,
    map: params.cache.overrides.types,
    key: JSON.stringify(params.overrides?.types),
    value: () => {
      const map: TypesMap = new Map([["array", { override: false, value: "array" }]]);

      for (const [key, value] of defaultTypesMap.entries()) {
        map.set(key, { override: false, value });
      }

      for (const [k, v] of Object.entries(params.overrides?.types ?? {})) {
        map.set(k, { override: true, value: typeof v === "string" ? v : v.return });
      }

      return map;
    },
  });
}

function resolveColumnOverridesMap(params: {
  overrides: GenerateParams["overrides"];
  cache: Cache;
  shouldCache: boolean;
}): Promise<Map<string, Map<string, string>>> {
  return getOrSetFromMapWithEnabled({
    shouldCache: params.shouldCache,
    map: params.cache.overrides.columns,
    key: JSON.stringify(params.overrides?.columns),
    value: () => {
      const map: Map<string, Map<string, string>> = new Map();

      for (const [colPath, type] of Object.entries(params.overrides?.columns ?? {})) {
        const [table, column] = colPath.split(".");

        if (table === undefined || column === undefined) {
          throw new Error(`Invalid override column key: ${colPath}. Expected format: table.column`);
        }

        // eslint-disable-next-line @typescript-eslint/no-unused-expressions
        map.has(table)
          ? map.get(table)?.set(column, type)
          : map.set(table, new Map([[column, type]]));
      }

      return map;
    },
  });
}

async function getDatabaseMetadata(sql: Sql) {
  const pgTypes = await getPgTypes(sql);
  const pgCols = await getPgCols(sql);
  const pgEnums = await getPgEnums(sql);
  const pgFns = await getPgFunctions(sql);
  const pgAggregateNames = await getPgAggregateFunctionNames(sql);
  const pgColsByTableOidCache = groupBy(pgCols, "tableOid");
  const pgColsBySchemaAndTableName = groupBy(pgCols, "schemaName", "tableName");
  const pgViewsBySchemaAndName = await getPgViews(sql);
  const pgFnsByName = groupBy(pgFns, "name");
  const pgTypeExprMap = await getPgTypeExprMap(sql);

  return {
    pgTypes,
    pgCols,
    pgEnums,
    pgColsByTableOidCache,
    pgColsBySchemaAndTableName,
    pgViewsBySchemaAndName,
    pgFnsByName,
    pgAggregateNames,
    pgTypeExprMap,
  };
}

export type PgViewsBySchemaAndName = Map<string, Map<string, LibPgQueryAST.SelectStmt>>;

interface PgViewRow {
  schemaName: string;
  viewName: string;
  definition: string;
}

async function getPgViews(sql: Sql): Promise<PgViewsBySchemaAndName> {
  const rows = await sql<PgViewRow[]>`
      SELECT
          pg_namespace.nspname AS "schemaName",
          pg_class.relname AS "viewName",
          pg_get_viewdef(pg_class.oid) AS "definition"
      FROM
          pg_class
          JOIN pg_namespace ON pg_namespace.oid = pg_class.relnamespace
      WHERE
          pg_class.relkind IN ('v', 'm')
          AND pg_namespace.nspname NOT IN ('pg_catalog', 'information_schema')
  `;

  const parsedRows = await Promise.all(
    rows.map(async (row) => ({ row, select: await tryParseViewSelect(row.definition) })),
  );

  const map: PgViewsBySchemaAndName = new Map();

  for (const { row, select } of parsedRows) {
    if (select === undefined) {
      continue;
    }

    const schemaViews = map.get(row.schemaName) ?? new Map<string, LibPgQueryAST.SelectStmt>();
    schemaViews.set(row.viewName, select);
    map.set(row.schemaName, schemaViews);
  }

  return map;
}

function tryParseViewSelect(definition: string): Promise<LibPgQueryAST.SelectStmt | undefined> {
  return parser
    .parse(definition)
    .then((parsed) => parsed.stmts[0]?.stmt?.SelectStmt)
    .catch(() => undefined);
}

type ColumnAnalysisResult = {
  described: postgres.Column<string>;
  astDescribed: ASTDescribedColumn | undefined;
  introspected: PgColRow | undefined;
  isNonNullableBasedOnAST: boolean;
};

function getTypedColumnEntries(params: {
  context: GenerateContext;
}): Extract<ResolvedTarget, { kind: "object" }> {
  const value = params.context.columns.map((col) =>
    getResolvedTargetEntry({ col, context: params.context }),
  );

  return { kind: "object", value };
}

function isNullableResolvedTarget(target: ResolvedTarget): boolean {
  switch (target.kind) {
    case "type":
      return ["any", "null"].includes(target.value) === false;
    case "union":
      return target.value.some(isNullableResolvedTarget);
    case "array":
      return isNullableResolvedTarget(target.value);
    case "object":
      return target.value.some(([, value]) => isNullableResolvedTarget(value));
    case "literal":
      return false;
  }
}

function buildInterfacePropertyValue(params: {
  key: string;
  value: ResolvedTarget;
  isNullable: boolean;
}): [string, ResolvedTarget] {
  const isNullable = params.isNullable && isNullableResolvedTarget(params.value);

  return [
    params.key,
    isNullable
      ? { kind: "union", value: [params.value, { kind: "type", value: "null", type: "null" }] }
      : params.value,
  ];
}

function containsUnknownType(type: ASTDescribedColumnType): boolean {
  switch (type.kind) {
    case "type":
      return type.value === "unknown" || type.type === "unknown";
    case "array":
      return containsUnknownType(type.value);
    case "union":
      return type.value.some(containsUnknownType);
    case "object":
      return type.value.some(([, value]) => containsUnknownType(value));
    case "literal":
      return containsUnknownType(type.base);
  }
}

function alignArrayElementTypes(
  type: ASTDescribedColumnType,
  replacement: ResolvedTarget,
  pgTypes: PgTypesMap,
): ResolvedTarget {
  switch (type.kind) {
    case "array":
      return { kind: "array", value: alignArrayElement(type.value, replacement, pgTypes) };
    case "union":
      return {
        kind: "union",
        value: type.value.map((value) =>
          value.kind === "array" ? alignArrayElementTypes(value, replacement, pgTypes) : value,
        ),
      };
    default:
      return type;
  }
}

function alignArrayElement(
  type: ASTDescribedColumnType,
  replacement: ResolvedTarget,
  pgTypes: PgTypesMap,
): ResolvedTarget {
  if (type.kind === "object") {
    return type;
  }

  if (type.kind === "array") {
    return { kind: "array", value: alignArrayElement(type.value, replacement, pgTypes) };
  }

  if (type.kind === "union") {
    const members = type.value.map((member) => {
      if (member.kind === "type" && member.value === "null") {
        return member;
      }

      if (member.kind === "object") {
        return member;
      }

      if (member.kind === "array") {
        return alignArrayElementTypes(member, replacement, pgTypes);
      }

      return alignArrayElement(member, replacement, pgTypes);
    });

    const uniqueMembers = members.filter(
      (member, index) =>
        members.findIndex((candidate) => sameResolvedType(candidate, member)) === index,
    );

    return uniqueMembers.length === 1 ? uniqueMembers[0] : { kind: "union", value: uniqueMembers };
  }

  if (type.kind === "literal") {
    const targetType = getResolvedTypeName(replacement);
    return targetType !== undefined && type.base.kind === "type" && type.base.type === targetType
      ? type
      : replacement;
  }

  if (type.value === "null" || type.value === "unknown" || type.type === "unknown") {
    return type;
  }

  if (
    [...pgTypes.values()].some((pgType) => pgType.name === type.type && pgType.typeCategory === "A")
  ) {
    return type;
  }

  const targetType = getResolvedTypeName(replacement);

  return targetType !== undefined && type.type === targetType ? type : replacement;
}

function getResolvedTypeName(type: ResolvedTarget): string | undefined {
  if (type.kind === "type") {
    return type.type;
  }

  if (type.kind === "literal") {
    return getResolvedTypeName(type.base);
  }

  if (type.kind === "union") {
    const names = new Set(type.value.map(getResolvedTypeName));
    return names.size === 1 ? names.values().next().value : undefined;
  }

  return undefined;
}

function sameResolvedType(left: ResolvedTarget, right: ResolvedTarget): boolean {
  if (left.kind !== right.kind) {
    return false;
  }

  if (left.kind === "type" && right.kind === "type") {
    return left.type === right.type && left.value === right.value;
  }

  if (left.kind === "literal" && right.kind === "literal") {
    return left.value === right.value && sameResolvedType(left.base, right.base);
  }

  return JSON.stringify(left) === JSON.stringify(right);
}

function isKnownDescribedType(oid: number, pgTypes: PgTypesMap): boolean {
  const pgType = pgTypes.get(oid);

  if (pgType === undefined) {
    return false;
  }

  const base = pgType.typeCategory === "A" ? pgTypes.get(pgType.typelem)?.name : pgType.name;

  return base !== undefined && defaultTypesMap.has(base);
}

function hasArrayAlternative(type: ASTDescribedColumnType): boolean {
  return type.kind === "array" || (type.kind === "union" && type.value.some(hasArrayAlternative));
}

function hasObjectAlternative(type: ASTDescribedColumnType): boolean {
  return type.kind === "object" || (type.kind === "union" && type.value.some(hasObjectAlternative));
}

function inferredTypeMatchesDescribed(params: {
  inferred: ASTDescribedColumnType;
  describedOid: number;
  pgTypes: PgTypesMap;
}): boolean {
  const described = params.pgTypes.get(params.describedOid);
  const isDescribedArray = described?.typeCategory === "A";
  const isJson = described?.name === "json" || described?.name === "jsonb";

  if (isJson && (hasObjectAlternative(params.inferred) || hasArrayAlternative(params.inferred))) {
    return true;
  }

  if (containsUnknownType(params.inferred)) {
    return (
      (isDescribedArray && hasArrayAlternative(params.inferred)) ||
      !isKnownDescribedType(params.describedOid, params.pgTypes)
    );
  }

  return isDescribedArray || !hasArrayAlternative(params.inferred);
}

function getResolvedTargetEntry(params: {
  col: ColumnAnalysisResult;
  context: GenerateContext;
}): ResolvedTargetEntry {
  const describedOid = params.col.introspected?.colBaseTypeOid ?? params.col.described.type;

  if (
    params.col.astDescribed !== undefined &&
    inferredTypeMatchesDescribed({
      inferred: params.col.astDescribed.type,
      describedOid,
      pgTypes: params.context.pgTypes,
    })
  ) {
    const describedPgType = params.context.pgTypes.get(describedOid);
    const elementOid = describedPgType?.typeCategory === "A" ? describedPgType.typelem : 0;
    const describedElement = params.context.pgTypes.get(elementOid);
    const isJsonElement = describedElement?.name === "json" || describedElement?.name === "jsonb";
    const inferredType = params.col.astDescribed.type;
    const resolvedType =
      elementOid !== 0 && hasArrayAlternative(inferredType) && !isJsonElement
        ? alignArrayElementTypes(
            inferredType,
            getResolvedTargetFromPgTypeOid(elementOid, params.context),
            params.context.pgTypes,
          )
        : inferredType;

    return [toCase(params.col.described.name, params.context.fieldTransform), resolvedType];
  }

  const pgTypeOid = describedOid;
  const pgType = params.context.pgTypes.get(pgTypeOid);

  const getEnumByOid = (oid: number): ResolvedTarget | undefined => {
    const pgEnum = params.context.pgEnums.get(oid);

    if (pgEnum === undefined) {
      return undefined;
    }

    return {
      kind: "union",
      value: pgEnum.values.map((value): ResolvedTarget => ({
        kind: "type",
        value: `'${escapeStringLiteral(value)}'`,
        type: pgEnum.name,
      })),
    };
  };

  const valueAsEnum = (() => {
    const enumTarget = getEnumByOid(pgTypeOid);

    if (enumTarget !== undefined) {
      return enumTarget;
    }

    if (pgType?.typelem !== undefined && pgType.typelem !== 0) {
      const elemEnumTarget = getEnumByOid(pgType.typelem);

      if (elemEnumTarget !== undefined) {
        return { kind: "array", value: elemEnumTarget } satisfies ResolvedTarget;
      }
    }

    return undefined;
  })();

  const valueAsType = getTsTypeFromPgTypeOid({
    pgTypeOid: pgTypeOid,
    pgTypes: params.context.pgTypes,
  });

  const valueAsOverride = (() => {
    const pgType = params.context.pgTypes.get(
      params.col.introspected?.colTypeOid ?? params.col.described.type,
    );

    if (!pgType) return undefined;

    const columnOverride = params?.context?.overrides?.columns
      .get(params.col.introspected?.tableName ?? "")
      ?.get(params.col.introspected?.colName ?? params.col.described.name);

    if (columnOverride !== undefined) {
      return { kind: "type", value: columnOverride, type: pgType.name } satisfies ResolvedTarget;
    }

    const typeOverride = params?.context?.overrides?.types.get(pgType.name);

    if (typeOverride !== undefined) {
      return {
        kind: "type",
        value: typeOverride.value,
        type: pgType.name,
      } satisfies ResolvedTarget;
    }

    return undefined;
  })();

  const value = valueAsOverride ?? valueAsEnum ?? valueAsType;
  const key = params.col.described.name ?? params.col.introspected?.colName;

  let isNonNullable = params.col.isNonNullableBasedOnAST;

  if (!isNonNullable && params.col.introspected !== undefined) {
    isNonNullable = params.col.introspected.colNotNull;

    if (
      isTableNullableDueToJoin(params.context.relationsWithJoins, params.col.introspected.tableName)
    ) {
      isNonNullable = false;
    }
  }

  return buildInterfacePropertyValue({
    key: toCase(key, params.context.fieldTransform),
    value: value,
    isNullable: !isNonNullable,
  });
}

function getTsTypeFromPgTypeOid(params: {
  pgTypes: PgTypesMap;
  pgTypeOid: number;
}): ResolvedTarget {
  const pgType = params.pgTypes.get(params.pgTypeOid);

  if (pgType === undefined) {
    return { kind: "type", value: "unknown", type: "unknown" };
  }

  if (pgType.typeCategory === "A") {
    const elementType = params.pgTypes.get(pgType.typelem);

    if (elementType === undefined || !defaultTypesMap.has(elementType.name)) {
      return { kind: "type", value: "unknown", type: "unknown" };
    }

    return {
      kind: "array",
      value: {
        kind: "type",
        value: defaultTypesMap.get(elementType.name) ?? "any",
        type: elementType.name,
      },
    };
  }

  if (!defaultTypesMap.has(pgType.name)) {
    return { kind: "type", value: "unknown", type: "unknown" };
  }

  return {
    kind: "type",
    value: defaultTypesMap.get(pgType.name) ?? "any",
    type: pgType.name,
  };
}

function getResolvedTargetFromPgTypeOid(
  pgTypeOid: number,
  context: GenerateContext,
): ResolvedTarget {
  const pgType = context.pgTypes.get(pgTypeOid);

  if (pgType === undefined) {
    return getTsTypeFromPgTypeOid({ pgTypeOid, pgTypes: context.pgTypes });
  }

  const override = context.overrides?.types.get(pgType.name);

  if (override?.override) {
    return { kind: "type", value: override.value, type: pgType.name };
  }

  const pgEnum = context.pgEnums.get(pgTypeOid);

  if (pgEnum !== undefined) {
    return {
      kind: "union",
      value: pgEnum.values.map((value) => ({
        kind: "type",
        value: `'${escapeStringLiteral(value)}'`,
        type: pgEnum.name,
      })),
    };
  }

  return getTsTypeFromPgTypeOid({ pgTypeOid, pgTypes: context.pgTypes });
}

interface PgEnumRow {
  oid: number;
  typname: string;
  enumlabel: string;
}

export type PgEnumsMaps = Map<number, { name: string; values: string[] }>;

async function getPgEnums(sql: Sql): Promise<PgEnumsMaps> {
  const rows = await sql<PgEnumRow[]>`
    SELECT pg_type.oid, pg_type.typname, pg_enum.enumlabel
    FROM pg_type
    JOIN pg_enum ON pg_enum.enumtypid = pg_type.oid
    WHERE pg_type.typtype = 'e'
    ORDER BY pg_type.typname, pg_enum.enumsortorder
  `;

  const map = new Map<number, { name: string; values: string[] }>();

  for (const row of rows) {
    const existing = map.get(row.oid);

    if (existing === undefined) {
      map.set(row.oid, {
        name: row.typname,
        values: [row.enumlabel],
      });

      continue;
    }

    existing.values.push(row.enumlabel);
  }

  return map;
}

interface PgTypeRow {
  oid: number;
  name: ColType;
  typelem: number;
  arrayTypeOid: number;
  typeCategory: string;
  schemaName: string;
  typeKind: string;
}

export type PgTypesMap = Map<number, PgTypeRow>;

async function getPgTypes(sql: Sql): Promise<PgTypesMap> {
  const rows = await sql<PgTypeRow[]>`
        SELECT
          pg_type.oid,
          pg_type.typname as name,
          pg_type.typelem,
          pg_type.typarray AS "arrayTypeOid",
          pg_type.typcategory AS "typeCategory",
          pg_namespace.nspname AS "schemaName",
          pg_type.typtype AS "typeKind"
        FROM pg_type
        JOIN pg_namespace ON pg_namespace.oid = pg_type.typnamespace
    `;

  const map = new Map<number, PgTypeRow>();

  for (const row of rows) {
    map.set(row.oid, row);
  }

  return map;
}

export interface PgColRow {
  schemaName: string;
  tableOid: number;
  tableName: string;
  colName: string;
  colTypeOid: number;
  colBaseTypeOid: number | null;
  colNum: number;
  colHasDef: boolean;
  colNotNull: boolean;
  colIdentity: string;
}

async function getPgCols(sql: Sql) {
  const rows = await sql<PgColRow[]>`
      SELECT
          pg_class.oid AS "tableOid",
          pg_namespace.nspname AS "schemaName",
          pg_class.relname AS "tableName",
          pg_attribute.attname AS "colName",
          pg_type.oid AS "colTypeOid",
          CASE
              WHEN pg_type.typtype = 'd' THEN
                  (SELECT pt.oid FROM pg_type pt WHERE pt.oid = pg_type.typbasetype)
              ELSE
                  NULL
          END AS "colBaseTypeOid",
          pg_attribute.attnum AS "colNum",
          pg_attribute.atthasdef "colHasDef",
          pg_attribute.attnotnull "colNotNull",
          pg_attribute.attidentity "colIdentity"
      FROM
          pg_attribute,
          pg_class,
          pg_type,
          pg_namespace
      WHERE TRUE
          AND pg_attribute.attrelid = pg_class.oid
          AND pg_attribute.atttypid = pg_type.oid
          AND pg_class.relnamespace = pg_namespace.oid
          AND pg_attribute.attnum >= 1
      ORDER BY
          pg_namespace.nspname,
          pg_class.relname,
          pg_attribute.attnum
  `;

  return rows;
}

export interface PgFnRow {
  schemaName: string;
  isVisible: boolean;
  name: string;
  argumentTypeOids: number[];
  defaultArgumentCount: number;
  variadicTypeOid: number;
  returnType: string;
  returnTypeOid: number;
  returnTypeIsConcrete: boolean;
}

async function getPgAggregateFunctionNames(sql: Sql): Promise<Set<string>> {
  const rows = await sql<{ name: string }[]>`
      SELECT DISTINCT proname AS name
      FROM pg_catalog.pg_proc
      WHERE prokind = 'a'
  `;

  return new Set(rows.map((row) => row.name));
}

async function getPgFunctions(sql: Sql) {
  const rows = await sql<
    {
      schemaName: string;
      isVisible: boolean;
      name: string;
      argumentTypeOids: number[];
      defaultArgumentCount: number;
      variadicTypeOid: number;
      returnType: string;
      returnTypeOid: number;
      returnTypeIsConcrete: boolean;
    }[]
  >`
      SELECT
          pg_namespace.nspname AS "schemaName",
          pg_catalog.pg_function_is_visible(pg_proc.oid) AS "isVisible",
          pg_proc.proname AS "name",
          array_to_json(pg_proc.proargtypes::oid[]::int[]) AS "argumentTypeOids",
          pg_proc.pronargdefaults AS "defaultArgumentCount",
          pg_proc.provariadic AS "variadicTypeOid",
          pg_type.typname AS "returnType",
          pg_proc.prorettype AS "returnTypeOid",
          pg_type.typtype <> 'p' AS "returnTypeIsConcrete"
      FROM
          pg_catalog.pg_proc
      JOIN
          pg_catalog.pg_namespace ON pg_namespace.oid = pg_proc.pronamespace
      JOIN
          pg_catalog.pg_type ON pg_proc.prorettype = pg_type.oid
      WHERE
          pg_proc.prokind IN ('f', 'a', 'w')
  `;

  return rows.map((row) => ({
    schemaName: row.schemaName,
    isVisible: row.isVisible,
    name: row.name,
    argumentTypeOids: row.argumentTypeOids,
    defaultArgumentCount: row.defaultArgumentCount,
    variadicTypeOid: row.variadicTypeOid,
    returnType: row.returnType,
    returnTypeOid: row.returnTypeOid,
    returnTypeIsConcrete: row.returnTypeIsConcrete,
  }));
}

async function getPgTypeExprMap(sql: Sql): Promise<Map<string, Map<string, Map<string, string>>>> {
  const rows = await sql<{ left: string; operator: string; right: string; result: string }[]>`
      SELECT
        l.typname as left,
        o.oprname as operator,
        r.typname as right,
        ret.typname AS result
      FROM pg_operator o
        JOIN pg_type l ON l.oid = o.oprleft
        JOIN pg_type r ON r.oid = o.oprright
        JOIN pg_type ret ON ret.oid = o.oprresult
      WHERE o.oprleft <> 0 AND o.oprright <> 0
  `;

  const map = new Map<string, Map<string, Map<string, string>>>();

  for (const row of rows) {
    const leftMap = map.get(row.left) ?? new Map<string, Map<string, string>>();
    const rightMap = leftMap.get(row.operator) ?? new Map<string, string>();
    rightMap.set(row.right, row.result);
    leftMap.set(row.operator, rightMap);
    map.set(row.left, leftMap);
  }

  return map;
}
