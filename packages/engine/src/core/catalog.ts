import type { RangeVar, TypeName } from "@pgsql/types";
import { ast } from "./ast";
import type { ArrayElementPolicy, Oid, StatementKind } from "./types";
import type { ColumnOrigin, SqlType } from "../render/render";
import type { JsonLeaf } from "./json";
import { UNPROVEN, toElementNullability, type Nullability } from "./rules";
import type { ColumnWrite } from "./writes";

export interface CatalogRelationColumn {
  readonly number: number;
  readonly name: string;
  readonly typeOid: Oid;
  readonly notNull: "enforced" | "not-valid" | "checked" | "none";
  readonly default: "none" | "null" | "expression";
  readonly identity: "" | "a" | "d";
  readonly generated: "" | "s" | "v";
  readonly generation: string | null;
}

export type CatalogKeyIndex = Readonly<{
  name: string;
  kind: "unique" | "exclusion" | "temporal";
  primary: boolean;
  deferrable: boolean;
  keyColumns: readonly number[];
  predicate: string | null;
}>;

export type CatalogForeignKey = Readonly<
  Record<"column" | "references" | "referencedColumn", number>
>;

export interface CatalogRelation {
  readonly oid: Oid;
  readonly schema: string;
  readonly name: string;
  readonly kind:
    "table" | "partitioned" | "view" | "materialized-view" | "foreign" | "sequence" | "composite";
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

export interface CatalogType {
  readonly oid: Oid;
  readonly schema: string;
  readonly name: string;
  readonly kind: "base" | "composite" | "domain" | "enum" | "pseudo" | "range" | "multirange";
  readonly element: Oid;
  readonly category: string;
  readonly preferred: boolean;
  readonly domainBase: Oid;
  readonly domainNotNull: boolean;
  readonly domainHasDefault: boolean;
  readonly relation: Oid;
  readonly enumLabels: readonly string[];
}

export type CatalogCheck = Readonly<{
  relation: Oid;
  column: number;
  domain: Oid;
  definition: string;
}>;

export interface FunctionBody {
  readonly sql: string;
  readonly atomic: boolean;
  readonly strict: boolean;
  readonly argNames: readonly string[];
  readonly argDefaults: string | null;
  readonly searchPath: readonly string[] | null;
  readonly definer: string | null;
}

export interface FunctionRow {
  readonly name: string;
  readonly schema: string;
  readonly oid: Oid;
  readonly argTypes: readonly Oid[];
  readonly resultType: Oid;
  readonly variadicType: Oid;
  readonly defaultCount: number;
  readonly returnsSet: boolean;
  readonly volatile: boolean;
  readonly extension: string | null;
  readonly resultColumns: readonly (string | null)[] | null;
  readonly resultTypes: readonly Oid[];
  readonly body: FunctionBody | null;
}

export interface OperatorRow {
  readonly name: string;
  readonly schema: string;
  readonly oid: Oid;
  readonly leftType: Oid;
  readonly rightType: Oid;
  readonly resultType: Oid;
  readonly volatile: boolean;
  readonly extension: string | null;
}

export interface CastRow {
  readonly sourceType: Oid;
  readonly targetType: Oid;
  readonly context: string;
  readonly method: string;
  readonly oid: Oid;
  readonly functionOid: Oid;
  readonly strict: boolean;
}

export interface CatalogSnapshot {
  readonly fingerprint: string;
  readonly serverVersion: number;
  readonly searchPath: readonly string[];
  readonly searchPathSetting: readonly string[];
  readonly user: string;
  readonly hiddenSchemas: ReadonlyMap<string, readonly string[]>;
  readonly relations: ReadonlyMap<Oid, CatalogRelation>;
  readonly relationsByName: ReadonlyMap<string, Oid>;
  readonly types: ReadonlyMap<Oid, CatalogType>;
  readonly checks: readonly CatalogCheck[];
  readonly functions: readonly FunctionRow[];
  readonly operators: readonly OperatorRow[];
  readonly casts: readonly CastRow[];
}

export interface StoredColumn {
  readonly relation: CatalogRelation;
  readonly column: CatalogRelationColumn;
}

interface StoredColumnState {
  readonly relation: CatalogRelation;
  readonly column: CatalogRelationColumn;
  readonly inherited?: boolean;
  readonly write?: ColumnWrite;
}

interface ResolveDescribedTypeOptions {
  readonly describedOid: Oid;
  readonly stored: StoredColumn | null;
  readonly policy: ArrayElementPolicy;
}

interface ResolveBaseSqlTypeOptions {
  readonly oid: Oid;
  readonly type: CatalogType;
  readonly policy: ArrayElementPolicy;
}

interface IsNotNullEnforcedOptions {
  readonly relation: CatalogRelation | undefined;
  readonly name: string;
  readonly inherited: boolean;
  readonly write: ColumnWrite;
}

export class CatalogSnapshotAccessor {
  readonly snapshot: CatalogSnapshot;
  readonly hasVolatileImplicitCast: boolean;
  private readonly typesByName: ReadonlyMap<string, readonly CatalogType[]>;
  private readonly arraysByElement: ReadonlyMap<Oid, readonly CatalogType[]>;
  private readonly compositesByRelation: ReadonlyMap<Oid, readonly CatalogType[]>;
  private readonly functionsByName: ReadonlyMap<string, readonly FunctionRow[]>;
  private readonly operatorsByName: ReadonlyMap<string, readonly OperatorRow[]>;
  private readonly castsByType: ReadonlyMap<Oid, readonly CastRow[]>;
  private readonly userFunctionNames: ReadonlySet<string>;
  private readonly userOperatorNames: ReadonlySet<string>;
  private readonly userCastTypes: ReadonlySet<Oid>;
  private readonly builtinTypeNames: ReadonlySet<string>;
  private readonly typeSchemas: readonly string[];
  private readonly pathed = new Map<string, CatalogSnapshotAccessor>();

  constructor(snapshot: CatalogSnapshot) {
    const types = [...snapshot.types.values()];
    const userCasts = snapshot.casts.filter(isUserCast);
    this.snapshot = snapshot;
    this.typesByName = Map.groupBy(types, (type) => type.name);
    this.arraysByElement = Map.groupBy(types.filter(isElementOf), (type) => type.element);
    this.compositesByRelation = Map.groupBy(types.filter(isComposite), (type) => type.relation);
    this.functionsByName = Map.groupBy(snapshot.functions, (row) => row.name);
    this.operatorsByName = Map.groupBy(snapshot.operators, (row) => row.name);
    this.castsByType = groupCastsByType(snapshot.casts);

    this.userFunctionNames = new Set(
      snapshot.functions
        .filter((row) => isUserRow(row) && snapshot.searchPath.includes(row.schema))
        .map((row) => row.name),
    );

    this.userOperatorNames = new Set(snapshot.operators.filter(isUserRow).map((row) => row.name));
    this.userCastTypes = new Set(userCasts.flatMap((cast) => [cast.sourceType, cast.targetType]));

    const volatileOids = new Set(
      snapshot.functions.filter((row) => row.volatile).map((row) => row.oid),
    );

    this.hasVolatileImplicitCast = userCasts.some((cast) => {
      return cast.context === "i" && volatileOids.has(cast.functionOid);
    });

    this.builtinTypeNames = new Set(types.filter(isBuiltinType).map((type) => type.name));
    this.typeSchemas = toTypeSearchPath(snapshot.searchPath);
  }

  toSearchPath(searchPath: readonly string[]): CatalogSnapshotAccessor {
    const full = toTypeSearchPath(searchPath);
    const key = full.join("\0");

    if (key === this.snapshot.searchPath.join("\0")) {
      return this;
    }

    const snapshot = { ...this.snapshot, searchPath: full };
    const known = this.pathed.get(key) ?? new CatalogSnapshotAccessor(snapshot);
    this.pathed.set(key, known);
    return known;
  }

  findFunctionRows(name: string): readonly FunctionRow[] {
    return this.functionsByName.get(name) ?? [];
  }

  findOperatorRows(name: string): readonly OperatorRow[] {
    return this.operatorsByName.get(name) ?? [];
  }

  findCastRows(type: Oid): readonly CastRow[] {
    return this.castsByType.get(type) ?? [];
  }

  hasUserFunction(name: string): boolean {
    return this.userFunctionNames.has(name);
  }

  hasUserOperator(name: string): boolean {
    return this.userOperatorNames.has(name);
  }

  hasUserCast(type: Oid): boolean {
    return this.userCastTypes.has(type);
  }

  resolveSqlType(oid: Oid, policy: ArrayElementPolicy): SqlType {
    const type = this.snapshot.types.get(oid);

    if (type === undefined) {
      return { kind: "unknown", oid };
    }

    switch (type.kind) {
      case "enum":
        return {
          kind: "enum",
          oid,
          name: this.toTypeName(type),
          labels: type.enumLabels,
          domain: null,
        };
      case "domain": {
        const base = this.resolveSqlType(type.domainBase, policy);
        return "domain" in base ? { ...base, domain: { oid, name: this.toTypeName(type) } } : base;
      }
      default:
        return this.resolveBaseSqlType({ oid, type, policy });
    }
  }

  resolveDescribedType({ describedOid, stored, policy }: ResolveDescribedTypeOptions): SqlType {
    const declared = stored === null ? null : this.snapshot.types.get(stored.column.typeOid);

    const declaredIsDomainOfDescribed =
      declared?.kind === "domain" && this.resolveBaseTypeOid(declared.oid) === describedOid;

    return this.resolveSqlType(declaredIsDomainOfDescribed ? declared.oid : describedOid, policy);
  }

  findStoredColumn(origin: ColumnOrigin | null): StoredColumn | null {
    if (origin === null) {
      return null;
    }

    const relation = this.snapshot.relations.get(origin.table);
    const column = relation?.columns.find((candidate) => candidate.number === origin.column);
    return relation === undefined || column === undefined ? null : { relation, column };
  }

  listFamilyOids(type: CatalogType): readonly Oid[] {
    const base = this.findBaseType(type);
    const element = this.findElementType(base);
    const domains = this.listDomainChain(type.oid).map(({ oid }) => oid);
    return [...domains, base.oid, ...(element === null ? [] : this.listFamilyOids(element))];
  }

  listDomainChain(oid: Oid): readonly CatalogType[] {
    const type = this.snapshot.types.get(oid);
    return type?.kind === "domain" ? [type, ...this.listDomainChain(type.domainBase)] : [];
  }

  findType(schemas: readonly (string | undefined)[], name: string | undefined) {
    const types = this.typesByName.get(name ?? "") ?? [];

    return schemas
      .map((schema) => types.find((type) => type.schema === schema))
      .find((type) => type !== undefined);
  }

  findNamedType(names: readonly (string | undefined)[]) {
    return this.findType(names.length > 1 ? [names.at(-2)] : this.typeSchemas, names.at(-1));
  }

  findCastType(typeName: TypeName | undefined): CatalogType | null {
    const base = this.findNamedType(ast.listNames(typeName?.names));

    if (base === undefined || typeName?.arrayBounds === undefined) {
      return base ?? null;
    }

    const arrays = this.arraysByElement.get(base.oid) ?? [];
    return arrays.find((type) => type.name === `_${base.name}`) ?? null;
  }

  findCastTypeName(typeName: TypeName | undefined): string | null {
    const plain = typeName?.typmods === undefined && typeName?.arrayBounds === undefined;
    const type = plain ? this.findCastType(typeName) : null;
    return type === null ? null : this.toTypeName(type);
  }

  findArrayType(element: Oid): CatalogType | null {
    return this.arraysByElement.get(element)?.find(isArrayType) ?? null;
  }

  findCompositeType(relation: Oid | null): CatalogType | null {
    const [first = null] = relation === null ? [] : (this.compositesByRelation.get(relation) ?? []);
    return first;
  }

  findResultType(oid: Oid): CatalogType | null {
    const type = this.snapshot.types.get(oid);
    return type === undefined || type.kind === "pseudo" ? null : type;
  }

  isTypeName(name: string): boolean {
    return this.typesByName.has(name);
  }

  getPathRank(row: FunctionRow | OperatorRow): number {
    return this.snapshot.searchPath.indexOf(row.schema);
  }

  findBaseType(type: CatalogType): CatalogType {
    return this.snapshot.types.get(this.resolveBaseTypeOid(type.oid)) ?? type;
  }

  findElementType(type: CatalogType): CatalogType | null {
    return this.snapshot.types.get(type.element) ?? null;
  }

  isOnSearchPath(row: FunctionRow | OperatorRow): boolean {
    return row.oid < FIRST_USER_OID || this.snapshot.searchPath.includes(row.schema);
  }

  listWrittenRelations(
    rangeVar: RangeVar | undefined,
    inherited: boolean,
  ): readonly CatalogRelation[] {
    const relation = this.findRangeRelation(rangeVar);
    const inheritors = inherited ? (relation?.inheritors ?? []) : [];
    const children = inheritors.flatMap((oid) => this.snapshot.relations.get(oid) ?? []);
    return relation === null ? [] : [relation, ...children];
  }

  findRangeRelation(rangeVar: RangeVar | undefined): CatalogRelation | null {
    const schema = rangeVar?.schemaname;
    const schemas = schema === undefined ? this.snapshot.searchPath : [schema];
    const name = String(rangeVar?.relname);

    const oid = schemas
      .map((candidate) => this.snapshot.relationsByName.get(buildRelationKey(candidate, name)))
      .find((found) => found !== undefined);

    return (oid === undefined ? undefined : this.snapshot.relations.get(oid)) ?? null;
  }

  resolveNullability(stored: StoredColumnState | null): Nullability {
    if (stored === null) {
      return UNPROVEN;
    }

    const { relation, column, inherited = true, write = "none" } = stored;

    if (this.isNotNullEnforced({ relation, name: column.name, inherited, write })) {
      return {
        kind: "nonnull",
        proof: { kind: "catalog-not-null", table: relation.oid, column: column.number },
      };
    }

    return { kind: "nullable", reason: { kind: "catalog-nullable" } };
  }

  private resolveBaseSqlType({ oid, type, policy }: ResolveBaseSqlTypeOptions): SqlType {
    if (isArrayType(type) && this.snapshot.types.get(type.element)?.kind !== "pseudo") {
      return {
        kind: "array",
        oid,
        element: this.resolveSqlType(type.element, policy),
        elements: toElementNullability(policy),
        domain: null,
      };
    }

    const name = this.toTypeName(type);

    switch (name) {
      case "json":
      case "jsonb":
        return { kind: "json", oid, shape: null, domain: null };
      default:
        return { kind: "scalar", oid, name, domain: null };
    }
  }

  isCheckEnforced(relation: CatalogRelation): boolean {
    const inheritors = relation.inheritors.map((oid) => this.snapshot.relations.get(oid));
    return [relation, ...inheritors].every((each) => each && ENFORCING_KINDS.has(each.kind));
  }

  toTypeName(type: CatalogType): string {
    const shadowsBuiltin = !isBuiltinType(type) && this.builtinTypeNames.has(type.name);
    return shadowsBuiltin ? `${type.schema}.${type.name}` : type.name;
  }

  resolveBaseTypeOid(oid: Oid): Oid {
    return this.listDomainChain(oid).at(-1)?.domainBase ?? oid;
  }

  private isNotNullEnforced({
    relation,
    name,
    inherited,
    write,
  }: IsNotNullEnforcedOptions): boolean {
    const column = relation?.columns.find((candidate) => candidate.name === name);

    if (relation === undefined || !ENFORCING_KINDS.has(relation.kind)) {
      return false;
    }

    if (column === undefined || !this.isNullRefused(column, write)) {
      return false;
    }

    return (
      !inherited ||
      relation.inheritors.every((oid) => {
        return this.isNotNullEnforced({
          relation: this.snapshot.relations.get(oid),
          name,
          inherited: false,
          write,
        });
      })
    );
  }

  private isNullRefused(column: CatalogRelationColumn, write: ColumnWrite) {
    if (write === "non-null-value") {
      return true;
    }

    const domains = this.listDomainChain(column.typeOid);

    if (write === "value" && domains.some((domain) => domain.domainNotNull)) {
      return true;
    }

    return column.notNull === "enforced" || (write !== "none" && column.notNull !== "none");
  }
}

const ACCESSORS = new WeakMap<CatalogSnapshot, CatalogSnapshotAccessor>();

export function toCatalogAccessor(snapshot: CatalogSnapshot): CatalogSnapshotAccessor {
  const known = ACCESSORS.get(snapshot) ?? new CatalogSnapshotAccessor(snapshot);
  ACCESSORS.set(snapshot, known);
  return known;
}

function isElementOf(type: CatalogType): boolean {
  return type.element !== 0;
}

function toTypeSearchPath(searchPath: readonly string[]): readonly string[] {
  return searchPath.includes("pg_catalog") ? searchPath : ["pg_catalog", ...searchPath];
}

function isBuiltinType(type: CatalogType): boolean {
  return type.schema === "pg_catalog";
}

function isComposite(type: CatalogType): boolean {
  return type.kind === "composite";
}

function isUserRow(row: FunctionRow | OperatorRow): boolean {
  return row.oid >= FIRST_USER_OID;
}

export function isUserCast(cast: CastRow): boolean {
  const userDefined = cast.oid >= FIRST_USER_OID || cast.functionOid >= FIRST_USER_OID;
  return cast.method === "f" && userDefined;
}

function groupCastsByType(casts: readonly CastRow[]): ReadonlyMap<Oid, readonly CastRow[]> {
  const byType = new Map<Oid, CastRow[]>();

  for (const cast of casts) {
    for (const type of new Set([cast.sourceType, cast.targetType])) {
      const rows = byType.get(type) ?? [];
      rows.push(cast);
      byType.set(type, rows);
    }
  }

  return byType;
}

export function toJsonLeaf(value: string | number | boolean): JsonLeaf {
  if (typeof value === "string") {
    return "string";
  }

  return typeof value === "number" ? "number" : "boolean";
}

export function isArrayType(type: CatalogType): boolean {
  return type.kind === "base" && type.element !== 0 && type.name.startsWith("_");
}

export const FIRST_USER_OID = 16384;

export function buildRelationKey(schema: string, name: string): string {
  return JSON.stringify([schema, name]);
}

const TS_TYPE_NAMES: Readonly<Record<string, string>> = {
  number: "int2 int4 oid float4 float8",
  boolean: "bool",
  Date: "date timestamp timestamptz",
  void: "void",
  any: "json jsonb bytea",
  string: `
    int8 numeric uuid text varchar bpchar char citext bit time timetz interval inet cidr macaddr
    macaddr8 money point line lseg box path polygon circle _record int2vector oidvector regclass
    regcollation regconfig regdictionary regnamespace regoper regoperator regproc regprocedure
    regrole regtype daterange int4range int8range numrange tsrange tstzrange datemultirange
    int4multirange int8multirange nummultirange tsmultirange tstzmultirange name aclitem cid
    jsonpath pg_lsn pg_snapshot refcursor tid tsquery tsvector txid_snapshot xid xid8 xml varbit
    record gtsvector pg_node_tree pg_ndistinct pg_dependencies pg_mcv_list`,
};

const TS_TYPES: ReadonlyMap<string, string> = new Map(
  Object.entries(TS_TYPE_NAMES).flatMap(([tsType, names]) => {
    return (names.match(/\S+/g) ?? []).map((name) => [name, tsType] as const);
  }),
);

export function toTsTypeName(typeName: string): string | null {
  return TS_TYPES.get(typeName) ?? null;
}

const ENFORCING_KINDS = new Set<CatalogRelation["kind"]>(["table", "partitioned", "sequence"]);
