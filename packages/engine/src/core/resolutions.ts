import type { ColumnRef, Node, ParseResult } from "@pgsql/types";
import { toCatalogAccessor, type CatalogSnapshot } from "./catalog";
import { UNPROVEN } from "./rules";
import { scopeBuilder } from "./relations";
import { type ExpressionScope, scopes } from "./scope";
import { type Query, ast } from "./ast";
import { CatalogBuiltinResolver } from "./builtins";
import type { ColumnOrigin } from "../render/render";
import type { Oid } from "./types";

export interface ColumnResolution {
  readonly location: number;
  readonly origin: ColumnOrigin;
}

export function listColumnResolutions(
  tree: ParseResult,
  snapshot: CatalogSnapshot,
): readonly ColumnResolution[] {
  const catalog = toCatalogAccessor(snapshot);

  const context = {
    snapshot,
    catalog,
    params: [],
    builtins: new CatalogBuiltinResolver({ catalog, params: [] }),
    derived: {
      resolve: () => UNPROVEN,
      resolveSourceElements: () => UNPROVEN,
      resolveSourceDepth: () => null,
      listKeyReadInputs: () => null,
    },
    parser: null,
    unreadViews: new Set<Oid>(),
  };

  return collectResolutions(
    scopeBuilder.buildExpressionScope({ statement: ast.getFirstStatement(tree), context }),
  );
}

function resolveReference(
  scope: ExpressionScope,
  columnRef: ColumnRef,
): readonly ColumnResolution[] {
  if (scopes.findStarredItems(scope, columnRef) !== null) {
    return [];
  }

  const origin = scopes.resolveReferenceOrigin(scope, columnRef);
  const location = Number(columnRef.location);

  if (origin === null) {
    return [];
  }

  return [{ location, origin: origin === "computed" ? { table: 0, column: 0 } : origin }];
}

function collectResolutions(scope: ExpressionScope): readonly ColumnResolution[] {
  const { query } = scope;

  const nodes = ast.collectOutsideSubqueries([
    query.targetList,
    query.returningClause,
    query.fromClause?.flatMap(listJoinConditions),
    query.usingClause?.flatMap(listJoinConditions),
    query.whereClause,
    query.groupClause,
    query.havingClause,
    query.sortClause?.filter((item) => !isOutputAlias(query, item)),
  ]);

  const own = nodes.flatMap(([key, node]) => {
    return key === "ColumnRef" ? resolveReference(scope, node) : [];
  });

  const sublinks = nodes.flatMap(([key, node]) => {
    if (key !== "SubLink") {
      return [];
    }

    return [
      scopeBuilder.buildExpressionScope({
        statement: ast.toStatement(node.subselect),
        context: scope,
        outer: scope,
      }),
    ];
  });

  return [...own, ...[...sublinks, ...scope.bodies].flatMap(collectResolutions)];
}

function isOutputAlias({ targetList }: Query, item: Node): boolean {
  const reference = ast.unwrap(ast.unwrap(item, "SortBy")?.node, "ColumnRef");
  const [name, ...rest] = ast.listNames(reference?.fields);

  return (
    name !== undefined &&
    rest.length === 0 &&
    (targetList ?? []).some((target) => ast.unwrap(target, "ResTarget")?.name === name)
  );
}

function listJoinConditions(item: Node | undefined): readonly Node[] {
  const join = ast.unwrap(item, "JoinExpr");

  if (join === undefined) {
    return [];
  }

  const own = join.quals === undefined ? [] : [join.quals];
  return [...own, ...listJoinConditions(join.larg), ...listJoinConditions(join.rarg)];
}
