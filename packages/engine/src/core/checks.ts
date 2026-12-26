import type { StoredColumn, CatalogSnapshotAccessor } from "./catalog";
import type { A_Expr, Node, TypeName } from "@pgsql/types";
import { ast } from "./ast";
import type { DescribedColumn, EngineOptions, Oid } from "./types";
import {
  type CheckConditionReader,
  type CheckedValue,
  getColumnName,
  unwrapCast,
} from "./check-conditions";
import type { SqlType } from "../render/render";

interface CheckedTypeResolverOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly options: EngineOptions;
  readonly conditions: CheckConditionReader;
}

interface ResolveCheckedTypeOptions {
  readonly described: DescribedColumn;
  readonly stored: StoredColumn | null;
  readonly sourceOid: Oid;
}

type Allowed = readonly string[] | null;

type CheckTest = "=" | "<@";

interface ExtractAllowedValuesOptions {
  readonly node: Node;
  readonly column: string;
  readonly test: CheckTest;
}

export class CheckedTypeResolver {
  private readonly catalog: CatalogSnapshotAccessor;
  private readonly options: EngineOptions;
  private readonly conditions: CheckConditionReader;

  constructor({ catalog, options, conditions }: CheckedTypeResolverOptions) {
    this.catalog = catalog;
    this.options = options;
    this.conditions = conditions;
  }

  resolve({ described, stored, sourceOid }: ResolveCheckedTypeOptions): SqlType {
    const { catalog, options } = this;
    const declaredOid = stored?.column.typeOid ?? sourceOid;
    const typeOid = catalog.resolveDescribedOid(described.typeOid, declaredOid);
    const type = catalog.resolveSqlType(typeOid, options.arrayElements);
    return this.resolveChecked({ typeOid, stored }, type);
  }

  resolveStored(stored: StoredColumn, type: SqlType): SqlType {
    return this.resolveChecked({ typeOid: stored.column.typeOid, stored }, toUncheckedType(type));
  }

  private resolveChecked(value: CheckedValue, type: SqlType): SqlType {
    const { catalog, options } = this;

    if (!options.checkUnions) {
      return type;
    }

    if (type.kind === "array") {
      const builtinContainment = !catalog.hasUserOperator("<@");
      const sets = builtinContainment ? this.listAllowedSets(value, CONTAINED) : [];
      return { ...type, element: toAllowedType(type.element, sets) };
    }

    const builtinEquality = !catalog.hasUserOperator("=");
    return toAllowedType(type, builtinEquality ? this.listAllowedSets(value, "=") : []);
  }

  private listAllowedSets(value: CheckedValue, test: CheckTest) {
    return this.conditions.listConditions(value).flatMap((condition) => {
      const allowed = extractAllowedValues({ ...condition, test });
      return allowed === null ? [] : [allowed];
    });
  }
}

const NARROWABLE = new Set(["text", "varchar"]);
const CONTAINED = "<@";

function isStringCast(typeName: TypeName | undefined): boolean {
  return NARROWABLE.has(ast.getBuiltinCastTarget(typeName) ?? "");
}

function isStringListCast(typeName: TypeName | undefined): boolean {
  const { names, typmods, arrayBounds } = typeName ?? {};
  const listed = typmods === undefined && arrayBounds !== undefined;
  return listed && NARROWABLE.has(ast.getBuiltinName(names) ?? "");
}

function unwrapStringCast(node: Node | undefined): Node | undefined {
  return unwrapCast(node, isStringCast);
}

function isAllStrings(values: readonly (string | null)[]): values is readonly string[] {
  return values.length > 0 && values.every((value) => value !== null);
}

function toUncheckedType(type: SqlType): SqlType {
  const [first = type] = type.kind === "union" ? type.members : [];
  return first.kind === "literal" ? first.base : first;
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
    getColumnName(unwrapStringCast(body.lexpr)) !== column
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
