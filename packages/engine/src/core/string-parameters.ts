import type { SqlType } from "../render/render";
import { toTsTypeName, type CatalogSnapshotAccessor } from "./catalog";
import { buildDescribe } from "./describe";
import type { Diagnostic } from "./diagnostics";
import type {
  EngineOptions,
  HostReplies,
  HostRequest,
  Oid,
  ParameterTypeFacts,
  QueryUnit,
  StringType,
} from "./types";

interface StringParameterResolverOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly unit: QueryUnit;
  readonly options: EngineOptions;
}

type NamedType = Extract<SqlType, { kind: "scalar" | "enum" }>;

export class StringParameterResolver {
  private readonly catalog: CatalogSnapshotAccessor;
  private readonly unit: QueryUnit;
  private readonly options: EngineOptions;
  private readonly strings: readonly ParameterTypeFacts[];
  private readonly overrides: ReadonlyMap<string, readonly StringType[]>;

  constructor({ catalog, unit, options }: StringParameterResolverOptions) {
    this.catalog = catalog;
    this.unit = unit;
    this.options = options;
    this.overrides = new Map(Object.entries(options.stringOverrides));

    this.strings =
      unit.sent === undefined ? [] : unit.params.filter(({ string }) => string !== undefined);
  }

  resolveStatement(replies: HostReplies): CheckedStatement {
    const { unit, strings } = this;
    const typed = new CheckedStatement(unit.sql, []);

    if (strings.length === 0 || replies.get(typed.describe.id)?.kind !== "error") {
      return typed;
    }

    const untyped = new CheckedStatement(unit.sql, strings);
    const reply = replies.get(untyped.describe.id);

    if (reply?.kind !== "described") {
      return untyped;
    }

    const accepted = strings.filter((param) => {
      return this.isAccepted(param, reply.params[param.index - 1]);
    });

    return new CheckedStatement(unit.sql, accepted);
  }

  private isAccepted({ string }: ParameterTypeFacts, oid: Oid): boolean {
    const type = this.catalog.resolveSqlType(oid, this.options.arrayElements);
    const override = this.findOverride(oid);

    if (override !== undefined) {
      const isArrayAsText = type.kind === "array" && override.includes("string");
      return isArrayAsText || override.includes(string?.isList ? "string[]" : "string");
    }

    if (string?.isList) {
      return type.kind === "array" && this.isReadAsString(type.element);
    }

    return this.isReadAsString(type);
  }

  private findOverride(oid: Oid): readonly StringType[] | undefined {
    const type = this.catalog.snapshot.types.get(oid);
    return type && this.overrides.get(this.catalog.toTypeName(type));
  }

  private isReadAsString(type: SqlType): boolean {
    switch (type.kind) {
      case "scalar":
        return (
          this.findNamedOverride(type) ??
          ((toTsTypeName(type.name) ?? "string") === "string" && !this.hasOverriddenDomain(type))
        );
      case "enum":
        return this.findNamedOverride(type) ?? false;
      case "literal":
      case "union":
      case "array":
      case "json":
      case "record":
      case "null":
      case "unknown":
        return false;
    }
  }

  private findNamedOverride({ name, domain }: NamedType): boolean | undefined {
    const override = this.overrides.get(domain?.name ?? "") ?? this.overrides.get(name);
    return override?.includes("string");
  }

  /** Postgres describes a parameter compared with a domain by the base type of the domain. */
  private hasOverriddenDomain({ oid }: NamedType): boolean {
    return [...this.catalog.snapshot.types.values()].some((type) => {
      const override = this.overrides.get(this.catalog.toTypeName(type));
      const isDomain = type.kind === "domain" && this.catalog.resolveBaseTypeOid(type.oid) === oid;
      return isDomain && override?.includes("string") === false;
    });
  }
}

class CheckedStatement {
  readonly describe: HostRequest;
  private readonly typedSql: string;
  private readonly untyped: ReadonlySet<number>;

  constructor(typedSql: string, untyped: readonly ParameterTypeFacts[]) {
    this.typedSql = typedSql;
    this.untyped = new Set(untyped.map(({ index }) => index));

    const sql = typedSql.replace(TEXT_CAST, (cast, placeholder: string, index: string) => {
      return this.untyped.has(Number(index)) ? placeholder : cast;
    });

    this.describe = buildDescribe(sql);
  }

  toTypedPosition(diagnostic: Diagnostic): Diagnostic {
    if (diagnostic.position === null) {
      return diagnostic;
    }

    const casts = [...this.typedSql.matchAll(TEXT_CAST)];

    const position = casts.reduce((current, match) => {
      const [cast, placeholder, index] = match;
      const isBefore = match.index + placeholder.length < current;
      const isRemoved = this.untyped.has(Number(index));
      return isBefore && isRemoved ? current + cast.length - placeholder.length : current;
    }, diagnostic.position);

    return { ...diagnostic, position };
  }
}

const TEXT_CAST = /(\$(\d+))::text(?:\[\])*/g;
