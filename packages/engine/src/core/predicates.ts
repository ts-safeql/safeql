import type { A_Expr, Node } from "@pgsql/types";
import { ast } from "./ast";

type ColumnValues = Readonly<{ column: string; values: readonly (string | null)[] }>;
type ColumnNames = readonly (string | undefined)[];
type Conjunct = Readonly<{ columns: ColumnNames; equality: ColumnValues | null }>;

interface CanProvePredicateOptions {
  readonly predicate: Node | undefined;
  readonly condition: Node | undefined;
  readonly textColumns: ReadonlySet<string>;
}

export function canProvePredicate(options: CanProvePredicateOptions): boolean {
  const given = listConjuncts(options.condition).map(describeConjunct);

  return listConjuncts(options.predicate)
    .map(describeConjunct)
    .every((part) => part.columns.length === 0 || given.some((each) => canProve(each, part)));

  function canProve(each: Conjunct, part: Conjunct): boolean {
    const isRelated = each.columns.some((name) => part.columns.includes(name));
    const [known, needed] = [each.equality, part.equality];

    if (!isRelated || known === null || needed === null || known.column !== needed.column) {
      return isRelated;
    }

    const isText = options.textColumns.has(known.column);
    return !isText || known.values.every((value) => needed.values.includes(value));
  }
}

function describeConjunct(node: Node): Conjunct {
  const references = ast.collectNodes(node, "ColumnRef");

  return {
    columns: references.map(({ fields }) => ast.listNames(fields).at(-1)),
    equality: findColumnValues(ast.unwrap(node, "A_Expr")),
  };
}

function listConjuncts(node: Node | undefined): readonly Node[] {
  const { boolop, args = [] } = ast.unwrap(node, "BoolExpr") ?? {};
  return boolop === "AND_EXPR" ? args.flatMap(listConjuncts) : node === undefined ? [] : [node];
}

function unwrapCasts(node: Node | undefined): Node | undefined {
  const cast = ast.unwrap(node, "TypeCast");
  return cast === undefined ? node : unwrapCasts(cast.arg);
}

function findColumnValues(expression: A_Expr | undefined): ColumnValues | null {
  if (expression === undefined || ast.getOperatorName(expression) !== "=") {
    return null;
  }

  const sides = [unwrapCasts(expression.lexpr), unwrapCasts(expression.rexpr)];
  const reference = sides.find((side) => ast.unwrap(side, "ColumnRef") !== undefined);
  const other = sides.find((side) => side !== reference);
  const column = ast.listNames(ast.unwrap(reference, "ColumnRef")?.fields).at(-1);
  const items = listComparedValues(expression, other);
  const values = items.map((item) => ast.getStringConstant(unwrapCasts(item)));

  return column === undefined || values.includes(null) ? null : { column, values };
}

function listComparedValues(
  { kind }: A_Expr,
  other: Node | undefined,
): readonly (Node | undefined)[] {
  const items = ast.unwrap(other, "List")?.items ?? ast.unwrap(other, "A_ArrayExpr")?.elements;

  switch (kind) {
    case "AEXPR_OP":
      return [other];
    case "AEXPR_IN":
    case "AEXPR_OP_ANY":
      return items ?? [undefined];
    default:
      return [undefined];
  }
}
