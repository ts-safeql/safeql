import type { ColumnRef, ParseResult } from "@pgsql/types";
import { toCatalogAccessor, type CatalogSnapshot } from "./catalog";
import { UNPROVEN } from "./rules";
import { scopeBuilder } from "./relations";
import { type ExpressionScope, scopes } from "./scope";
import { ast } from "./ast";
import { CatalogBuiltinResolver } from "./builtins";
import type { ColumnOrigin } from "../render/render";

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
    },
    parser: null,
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
  const { targetList, returningClause, whereClause, havingClause } = scope.query;

  const nodes = ast.collectOutsideSubqueries([
    targetList,
    returningClause,
    whereClause,
    havingClause,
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
