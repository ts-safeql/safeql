import type { ArrayElementPolicy, Oid, StatementKind } from "./types";
import type { ColumnOrigin, SqlType } from "../render/render";
import { toElementNullability } from "./rules";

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

export interface FunctionRow {
  readonly name: string;
  readonly schema: string;
  readonly oid: Oid;
  readonly argTypes: readonly Oid[];
  readonly resultType: Oid;
  readonly variadicType: Oid;
  readonly defaultCount: number;
}

export interface OperatorRow {
  readonly name: string;
  readonly schema: string;
  readonly oid: Oid;
  readonly leftType: Oid;
  readonly rightType: Oid;
  readonly resultType: Oid;
}

export interface CastRow {
  readonly sourceType: Oid;
  readonly targetType: Oid;
  readonly context: string;
  readonly method: string;
  readonly oid: Oid;
  readonly functionOid: Oid;
}

export interface CatalogSnapshot {
  readonly fingerprint: string;
  readonly serverVersion: number;
  readonly searchPath: readonly string[];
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

interface ResolveBaseSqlTypeOptions {
  readonly oid: Oid;
  readonly type: CatalogType;
  readonly policy: ArrayElementPolicy;
}

export class CatalogSnapshotAccessor {
  readonly snapshot: CatalogSnapshot;

  constructor(snapshot: CatalogSnapshot) {
    this.snapshot = snapshot;
  }

  resolveSqlType(oid: Oid, policy: ArrayElementPolicy): SqlType {
    const type = this.snapshot.types.get(oid);

    if (type === undefined) {
      return { kind: "unknown", oid };
    }

    switch (type.kind) {
      case "enum":
        return { kind: "enum", oid, name: type.name, labels: type.enumLabels };
      case "domain": {
        const base = this.resolveSqlType(type.domainBase, policy);
        return base.kind === "scalar" ? { ...base, domain: { oid, name: type.name } } : base;
      }
      default:
        return this.resolveBaseSqlType({ oid, type, policy });
    }
  }

  findStoredColumn(origin: ColumnOrigin | null): StoredColumn | null {
    if (origin === null) {
      return null;
    }

    const relation = this.snapshot.relations.get(origin.table);
    const column = relation?.columns.find((candidate) => candidate.number === origin.column);
    return relation === undefined || column === undefined ? null : { relation, column };
  }

  private resolveBaseSqlType({ oid, type, policy }: ResolveBaseSqlTypeOptions): SqlType {
    if (isArrayType(type) && this.snapshot.types.get(type.element)?.kind !== "pseudo") {
      return {
        kind: "array",
        oid,
        element: this.resolveSqlType(type.element, policy),
        elements: toElementNullability(policy),
      };
    }

    switch (type.name) {
      case "json":
      case "jsonb":
        return { kind: "json", oid, shape: null };
      default:
        return { kind: "scalar", oid, name: type.name, domain: null };
    }
  }
}

const ACCESSORS = new WeakMap<CatalogSnapshot, CatalogSnapshotAccessor>();

export function toCatalogAccessor(snapshot: CatalogSnapshot): CatalogSnapshotAccessor {
  const known = ACCESSORS.get(snapshot) ?? new CatalogSnapshotAccessor(snapshot);
  ACCESSORS.set(snapshot, known);
  return known;
}

export function isArrayType(type: CatalogType): boolean {
  return type.element !== 0 && type.name.startsWith("_");
}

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

const TS_TYPES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(TS_TYPE_NAMES).flatMap(([tsType, names]) => {
    return (names.match(/\S+/g) ?? []).map((name) => [name, tsType]);
  }),
);

export function toTsTypeName(typeName: string): string | null {
  return TS_TYPES[typeName] ?? null;
}
