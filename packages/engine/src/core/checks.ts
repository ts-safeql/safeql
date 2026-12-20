import { type StoredColumn, type CatalogSnapshot, type CatalogSnapshotAccessor } from "./catalog";
import type { A_Expr, Node, TypeName } from "@pgsql/types";
import { ast } from "./ast";
import type { DescribedColumn, EngineOptions } from "./types";
import type { Parser } from "./engine";
import type { SqlType } from "../render/render";

interface CheckedTypeResolverOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly options: EngineOptions;
  readonly parser: Parser;
}

type Allowed = readonly string[] | null;

type CheckTest = "=" | "<@";

interface ResolveAllowedValuesOptions {
  readonly definition: string;
  readonly column: string;
  readonly test: CheckTest;
}

interface ExtractAllowedValuesOptions {
  readonly node: Node;
  readonly column: string;
  readonly test: CheckTest;
}

export class CheckedTypeResolver {
  private readonly catalog: CatalogSnapshotAccessor;
  private readonly options: EngineOptions;
  private readonly parser: Parser;

  constructor({ catalog, options, parser }: CheckedTypeResolverOptions) {
    this.catalog = catalog;
    this.options = options;
    this.parser = parser;
  }

  resolve(described: DescribedColumn, stored: StoredColumn | null): SqlType {
    const { catalog, options } = this;

    const type = catalog.resolveDescribedType({
      describedOid: described.typeOid,
      stored,
      policy: options.arrayElements,
    });

    return stored === null ? type : this.resolveStored(stored, type);
  }

  resolveStored(stored: StoredColumn, type: SqlType): SqlType {
    const { catalog, options } = this;

    if (!options.checkUnions) {
      return type;
    }

    if (type.kind === "array") {
      const builtinContainment = !catalog.hasUserOperator("<@");
      const sets = builtinContainment ? this.listAllowedSets(stored, CONTAINED) : [];
      return { ...type, element: toAllowedType(type.element, sets) };
    }

    const builtinEquality = !catalog.hasUserOperator("=");
    return toAllowedType(type, builtinEquality ? this.listAllowedSets(stored, "=") : []);
  }

  private listAllowedSets({ relation, column }: StoredColumn, test: CheckTest) {
    const domains = this.catalog.listDomainChain(column.typeOid).map((domain) => domain.oid);

    return this.catalog.snapshot.checks.flatMap((check) => {
      const own = check.relation === relation.oid && check.column === column.number;

      if (!own && !domains.includes(check.domain)) {
        return [];
      }

      const allowed = this.resolveAllowedValues({
        definition: check.definition,
        column: own ? column.name : DOMAIN_VALUE,
        test,
      });

      return allowed === null ? [] : [allowed];
    });
  }

  private resolveAllowedValues({ definition, column, test }: ResolveAllowedValuesOptions): Allowed {
    const known = allowedByDefinition.get(this.catalog.snapshot) ?? new Map<string, Allowed>();
    allowedByDefinition.set(this.catalog.snapshot, known);
    const key = `${test}\u0000${column}\u0000${definition}`;

    if (known.has(key)) {
      return known.get(key) ?? null;
    }

    const parsed = this.parser.parse(`SELECT 1 WHERE ${definition.replace(/^CHECK /, "")}`);
    const [, statement] = parsed.ok ? ast.getFirstStatement(parsed.tree) : [];
    const node = statement?.whereClause;
    const allowed = node === undefined ? null : extractAllowedValues({ node, column, test });
    known.set(key, allowed);
    return allowed;
  }
}

const NARROWABLE = new Set(["text", "varchar"]);
const CONTAINED = "<@";
const DOMAIN_VALUE = "value";
const allowedByDefinition = new WeakMap<CatalogSnapshot, Map<string, Allowed>>();

function isStringCast(typeName: TypeName | undefined): boolean {
  return NARROWABLE.has(ast.getBuiltinCastTarget(typeName) ?? "");
}

function isStringListCast(typeName: TypeName | undefined): boolean {
  const { names, typmods, arrayBounds } = typeName ?? {};
  const listed = typmods === undefined && arrayBounds !== undefined;
  return listed && NARROWABLE.has(ast.getBuiltinName(names) ?? "");
}

function unwrapCast(node: Node | undefined, isKept: typeof isStringCast): Node | undefined {
  const cast = ast.unwrap(node, "TypeCast");

  if (cast === undefined) {
    return node;
  }

  return isKept(cast.typeName) ? unwrapCast(cast.arg, isKept) : undefined;
}

function unwrapStringCast(node: Node | undefined): Node | undefined {
  return unwrapCast(node, isStringCast);
}

function getColumnName(node: Node | undefined): string | null {
  const [name, ...rest] = ast.listNames(ast.unwrap(unwrapStringCast(node), "ColumnRef")?.fields);

  return name === undefined || rest.length > 0 ? null : name;
}

function isAllStrings(values: readonly (string | null)[]): values is readonly string[] {
  return values.length > 0 && values.every((value) => value !== null);
}

function toAllowedType(type: SqlType, sets: readonly (readonly string[])[]): SqlType {
  const [first, ...rest] = sets;
  const allowed = [...new Set(first)].filter((value) => rest.every((set) => set.includes(value)));

  if (type.kind !== "scalar" || !NARROWABLE.has(type.name) || allowed.length === 0) {
    return type;
  }

  const members = allowed.map((value): SqlType => ({ kind: "literal", value, base: type }));
  const [only] = members;
  return members.length === 1 ? only : { kind: "union", members };
}

function extractAllowedValues({ node, column, test }: ExtractAllowedValuesOptions): Allowed {
  const [key, body] = ast.getEntry(node);

  if (key === "BoolExpr" && body.boolop === "OR_EXPR") {
    const arms = (body.args ?? []).map((arm) => {
      return extractAllowedValues({ node: arm, column, test });
    });

    return arms.every((arm) => arm !== null) ? arms.flatMap((arm) => arm ?? []) : null;
  }

  if (
    key !== "A_Expr" ||
    ast.getOperatorName(body) !== test ||
    getColumnName(body.lexpr) !== column
  ) {
    return null;
  }

  const items = listComparedItems(body).map(unwrapStringCast);
  const values = items.map((item) => ast.getStringConstant(item));
  return isAllStrings(values) ? values : null;
}

function listComparedItems(expression: A_Expr): readonly (Node | undefined)[] {
  const { rexpr } = expression;

  switch (expression.kind) {
    case "AEXPR_OP":
      return ast.getOperatorName(expression) === CONTAINED
        ? listArrayItems(rexpr)
        : [unwrapStringCast(rexpr)];
    case "AEXPR_OP_ANY":
      return listArrayItems(rexpr);
    default:
      return [];
  }
}

function listArrayItems(node: Node | undefined): readonly (Node | undefined)[] {
  return ast.unwrap(unwrapCast(node, isStringListCast), "A_ArrayExpr")?.elements ?? [];
}
