import {
  toCatalogAccessor,
  toTsTypeName,
  type CatalogSnapshot,
  type CatalogSnapshotAccessor,
} from "../core/catalog";
import type { ArrayElementPolicy, Oid, QueryAnalysis } from "../core/types";
import type { JsonShape } from "../core/json";
import type { Nullability } from "../core/rules";

export type TsType = Readonly<
  | { kind: "type"; value: string; type: string; base?: string }
  | { kind: "literal"; value: string; base: TsType }
  | { kind: "union"; value: readonly TsType[] }
  | { kind: "array"; value: TsType; syntax?: "array-type" | "type-reference" }
  | { kind: "object"; value: readonly (readonly [key: string, type: TsType, optional?: boolean])[] }
>;

export type Rendered = Readonly<{
  output: Extract<TsType, { readonly kind: "object" }> | null;
  unknownColumns: readonly string[];
}>;

type TypeOverride =
  string | Readonly<{ parameter: string | { readonly regex: string }; return: string }>;

type Overrides = Readonly<{
  types: Record<string, TypeOverride>;
  columns: Record<string, string>;
}>;

export type IdentifierCase = "snake" | "pascal" | "camel" | "screaming snake";

export interface RenderOptions {
  readonly overrides: Overrides;
  readonly fieldTransform: IdentifierCase | null;
}

type Domain = Readonly<{ oid: Oid; name: string }> | null;

export type SqlType = Readonly<
  | { kind: "scalar"; oid: Oid; name: string; domain: Domain }
  | { kind: "enum"; oid: Oid; name: string; labels: readonly string[]; domain: Domain }
  | { kind: "literal"; value: string | number | boolean; base: SqlType }
  | { kind: "union"; members: readonly SqlType[] }
  | { kind: "array"; oid: Oid; element: SqlType; elements: Nullability; domain: Domain }
  | { kind: "json"; oid: Oid; shape: JsonShape | null; domain: Domain }
  | {
      kind: "record";
      oid: Oid | null;
      fields: readonly Readonly<{ name: string; type: SqlType; nullability: Nullability }>[];
    }
  | { kind: "null" }
  | { kind: "unknown"; oid: Oid | null }
>;

export type ColumnOrigin = Readonly<{ table: Oid; column: number }>;

export interface Column {
  readonly name: string;
  readonly type: SqlType;
  readonly nullability: Nullability;
  readonly origin: ColumnOrigin | null;
}

interface RenderParams {
  readonly analysis: QueryAnalysis;
  readonly snapshot: CatalogSnapshot;
  readonly arrayElements: ArrayElementPolicy;
  readonly options: RenderOptions;
}

export function render({ analysis, snapshot, arrayElements, options }: RenderParams): Rendered {
  if (analysis.columns === null) {
    return { output: null, unknownColumns: [] };
  }

  const renderer = new TypeRenderer({ snapshot, arrayElements, options });

  return {
    output: {
      kind: "object",
      value: analysis.columns.map((column) => {
        return [toFieldName(column.name, options.fieldTransform), renderer.renderColumn(column)];
      }),
    },
    unknownColumns: analysis.columns
      .filter((column) => column.type.kind === "unknown")
      .map((column) => column.name),
  };
}

interface TypeRendererOptions {
  readonly snapshot: CatalogSnapshot;
  readonly arrayElements: ArrayElementPolicy;
  readonly options: RenderOptions;
}

type SqlTypeOf<Kind extends SqlType["kind"]> = Extract<SqlType, { kind: Kind }>;

class TypeRenderer {
  private readonly catalog: CatalogSnapshotAccessor;
  private readonly arrayElements: ArrayElementPolicy;
  private readonly options: RenderOptions;
  private readonly typeOverrides: ReadonlyMap<string, TypeOverride>;
  private readonly columnOverrides: ReadonlyMap<string, string>;

  constructor({ snapshot, arrayElements, options }: TypeRendererOptions) {
    this.catalog = toCatalogAccessor(snapshot);
    this.arrayElements = arrayElements;
    this.options = options;
    this.typeOverrides = new Map(Object.entries(options.overrides.types));
    this.columnOverrides = new Map(Object.entries(options.overrides.columns));
  }

  renderColumn(column: Column): TsType {
    const value = this.findColumnOverride(column) ?? this.renderType(column.type);
    return applyNullability(column.nullability, value);
  }

  renderType(type: SqlType): TsType {
    switch (type.kind) {
      case "scalar":
        return this.renderScalar(type);
      case "enum":
        return this.renderEnum(type);
      case "literal":
        return {
          kind: "literal",
          value: formatLiteral(type.value),
          base: this.renderType(type.base),
        };
      case "union":
        return { kind: "union", value: type.members.map((member) => this.renderType(member)) };
      case "array":
        return this.renderArray(type);
      case "json":
        return (
          this.findOverride(type.domain?.name) ??
          this.findOverride(this.findTypeName(type.oid)) ??
          ANY_TYPE
        );
      case "null":
        return NULL_TYPE;
      case "record":
      case "unknown":
        return UNKNOWN_TYPE;
    }
  }

  private renderScalar(type: SqlTypeOf<"scalar">): TsType {
    return (
      this.findOverride(type.domain?.name) ??
      this.findOverride(type.name) ?? {
        kind: "type",
        value: toTsTypeName(type.name) ?? "string",
        type: type.name,
      }
    );
  }

  private renderEnum(type: SqlTypeOf<"enum">): TsType {
    return (
      this.findOverride(type.domain?.name) ??
      this.findOverride(type.name) ?? {
        kind: "union",
        value: type.labels.map((label) => ({
          kind: "type",
          value: quoteStringLiteral(label),
          type: type.name,
        })),
      }
    );
  }

  private renderArray(type: SqlTypeOf<"array">): TsType {
    const element = this.renderType(type.element);

    return (
      this.findOverride(type.domain?.name) ??
      this.findOverride(this.findTypeName(type.oid)) ?? {
        kind: "array",
        value: applyNullability(type.elements, element),
      }
    );
  }

  private findTypeName(oid: Oid | null): string | undefined {
    return oid === null ? undefined : this.catalog.snapshot.types.get(oid)?.name;
  }

  private findOverride(typeName: string | undefined): TsType | null {
    if (typeName === undefined) {
      return null;
    }

    const override = this.typeOverrides.get(typeName);

    if (override === undefined) {
      return null;
    }

    const value = typeof override === "string" ? override : override.return;
    return { kind: "type", value, type: typeName };
  }

  private findColumnOverride(column: Column): TsType | null {
    const stored = this.catalog.findStoredColumn(column.origin);

    if (stored === null) {
      return null;
    }

    const value = this.columnOverrides.get(`${stored.relation.name}.${stored.column.name}`);

    if (value === undefined) {
      return null;
    }

    return { kind: "type", value, type: this.findTypeName(stored.column.typeOid) ?? "unknown" };
  }
}

export function quoteStringLiteral(value: string): string {
  const escaped = JSON.stringify(value).slice(1, -1).replace(/\\"/g, '"');
  return `'${escaped.replace(/'/g, "\\'")}'`;
}

const NULL_TYPE: TsType = { kind: "type", value: "null", type: "null" };
const UNKNOWN_TYPE: TsType = { kind: "type", value: "unknown", type: "unknown" };
const ANY_TYPE: TsType = { kind: "type", value: "any", type: "json" };

const CASE_TRANSFORMS = {
  camel: toCamelCase,
  pascal: (name) => toCamelCase(name).replace(/^[a-z]/, (letter) => letter.toUpperCase()),
  snake: toSnakeCase,
  "screaming snake": (name) => toSnakeCase(name).toUpperCase(),
} satisfies Record<IdentifierCase, (name: string) => string>;

function toFieldName(name: string, transform: IdentifierCase | null): string {
  return transform === null ? name : CASE_TRANSFORMS[transform](name);
}

function toCamelCase(name: string): string {
  return name.replace(/([-_][a-z])/gi, (part) => part.toUpperCase().replace(/[-_]/, ""));
}

function toSnakeCase(name: string): string {
  return name
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
    .toLowerCase();
}

function formatLiteral(value: string | number | boolean): string {
  return typeof value === "string" ? quoteStringLiteral(value) : String(value);
}

function applyNullability(nullability: Nullability, type: TsType): TsType {
  return nullability.kind === "nullable" ? addNull(type) : type;
}

function addNull(type: TsType): TsType {
  if (type.kind === "type" && isNullAbsorbing(type.value)) {
    return type;
  }

  const members = type.kind === "union" ? type.value : [type];
  return { kind: "union", value: [...members, NULL_TYPE] };
}

function isNullAbsorbing(value: string): boolean {
  switch (value) {
    case "any":
    case "null":
      return true;
    default:
      return false;
  }
}
