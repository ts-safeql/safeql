import type { ParseResult } from "@pgsql/types";
import { ast } from "./ast";

export function hasNullingClause(tree: ParseResult): boolean {
  return (
    ast.hasNode(tree, "GroupingSet") ||
    ast.collectNodes(tree, "JoinExpr").some((join) => join.jointype !== "JOIN_INNER")
  );
}
