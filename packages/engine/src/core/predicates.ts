import type { A_Expr, Node, TypeCast } from "@pgsql/types";
import type { CatalogRelation, CatalogSnapshotAccessor, CatalogType } from "./catalog";
import { ast } from "./ast";
import type { Oid } from "./types";

type ColumnValues = Readonly<{ column: string; values: readonly (string | null)[] }>;
type ColumnNames = readonly (string | undefined)[];
type Conjunct = Readonly<{ columns: ColumnNames; equality: ColumnValues | null }>;

interface PredicateMatcherOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly relation: CatalogRelation;
}

interface CanProveOptions {
  readonly predicate: Node | undefined;
  readonly condition: Node | undefined;
}

export class PredicateMatcher {
  private readonly catalog: CatalogSnapshotAccessor;
  private readonly relation: CatalogRelation;

  constructor({ catalog, relation }: PredicateMatcherOptions) {
    this.catalog = catalog;
    this.relation = relation;
  }

  canProve({ predicate, condition }: CanProveOptions): boolean {
    const given = listConjuncts(condition).map((node) => this.describeConjunct(node));

    return listConjuncts(predicate)
      .map((node) => this.describeConjunct(node))
      .every(({ columns, equality }) => {
        return (
          columns.length === 0 || given.some((each) => canProvePart(each, { columns, equality }))
        );
      });
  }

  private describeConjunct(node: Node): Conjunct {
    const references = ast.collectNodes(node, "ColumnRef");

    return {
      columns: references.map(({ fields }) => ast.listNames(fields).at(-1)),
      equality: this.findColumnValues(ast.unwrap(node, "A_Expr")),
    };
  }

  private findColumnValues(expression: A_Expr | undefined): ColumnValues | null {
    if (expression === undefined || ast.getOperatorName(expression) !== "=") {
      return null;
    }

    const sides = [this.unwrapCasts(expression.lexpr), this.unwrapCasts(expression.rexpr)];
    const reference = sides.find((side) => ast.unwrap(side, "ColumnRef") !== undefined);
    const other = sides.find((side) => side !== reference);
    const name = ast.listNames(ast.unwrap(reference, "ColumnRef")?.fields).at(-1);
    const column = this.relation.columns.find((candidate) => candidate.name === name);

    if (column === undefined || !this.isTextOrEnum(column.typeOid)) {
      return null;
    }

    const items = listComparedValues(expression, other);
    const values = items.map((item) => ast.getStringConstant(this.unwrapCasts(item)));
    return values.includes(null) ? null : { column: column.name, values };
  }

  private unwrapCasts(node: Node | undefined): Node | undefined {
    const cast = ast.unwrap(node, "TypeCast");
    return cast !== undefined && this.hasSameValue(cast) ? this.unwrapCasts(cast.arg) : node;
  }

  private hasSameValue({ typeName }: TypeCast): boolean {
    const type = this.catalog.findCastType({ ...typeName, arrayBounds: undefined });
    return type !== null && typeName?.typmods === undefined && isTextOrEnumType(type);
  }

  private isTextOrEnum(oid: Oid): boolean {
    const type = this.catalog.snapshot.types.get(this.catalog.resolveBaseTypeOid(oid));
    return type !== undefined && isTextOrEnumType(type);
  }
}

function isTextOrEnumType({ schema, name, kind }: CatalogType): boolean {
  return kind === "enum" || (schema === "pg_catalog" && ["text", "varchar"].includes(name));
}

function canProvePart(given: Conjunct, part: Conjunct): boolean {
  const isRelated = given.columns.some((name) => part.columns.includes(name));
  const [known, needed] = [given.equality, part.equality];

  if (!isRelated || known === null || needed === null || known.column !== needed.column) {
    return isRelated;
  }

  return known.values.every((value) => needed.values.includes(value));
}

function listConjuncts(node: Node | undefined): readonly Node[] {
  const { boolop, args = [] } = ast.unwrap(node, "BoolExpr") ?? {};
  return boolop === "AND_EXPR" ? args.flatMap(listConjuncts) : node === undefined ? [] : [node];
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
