/*
 * Follows exprLocation() in src/backend/nodes/nodeFuncs.c of PostgreSQL 19, for the nodes a raw
 * parse tree holds.
 *
 * Portions Copyright (c) 1996-2026, PostgreSQL Global Development Group
 * Portions Copyright (c) 1994, Regents of the University of California
 */
import type { Value } from "./nodes";

type Rule =
  | "own"
  | readonly ["child", string]
  | readonly ["leftmost", string]
  | readonly ["childFirst", string];

const RULES: Readonly<Record<string, Rule>> = {
  RangeVar: "own",
  TableFunc: "own",
  NamedArgExpr: ["leftmost", "arg"],
  BoolExpr: ["leftmost", "args"],
  SubLink: ["childFirst", "testexpr"],
  CaseExpr: "own",
  CaseWhen: "own",
  RowExpr: "own",
  CoalesceExpr: "own",
  MinMaxExpr: "own",
  SQLValueFunction: "own",
  XmlExpr: ["leftmost", "args"],
  JsonFormat: "own",
  JsonValueExpr: ["child", "raw_expr"],
  JsonIsPredicate: "own",
  JsonBehavior: ["child", "expr"],
  NullTest: ["leftmost", "arg"],
  BooleanTest: ["leftmost", "arg"],
  SetToDefault: "own",
  IntoClause: ["child", "rel"],
  A_Expr: ["leftmost", "lexpr"],
  ColumnRef: "own",
  ParamRef: "own",
  A_Const: "own",
  FuncCall: ["leftmost", "args"],
  A_ArrayExpr: "own",
  ResTarget: "own",
  MultiAssignRef: ["child", "source"],
  CollateClause: ["child", "arg"],
  SortBy: ["child", "node"],
  WindowDef: "own",
  RangeTableSample: "own",
  TypeName: "own",
  ColumnDef: "own",
  IndexElem: "own",
  Constraint: "own",
  FunctionParameter: "own",
  XmlSerialize: "own",
  GroupingSet: "own",
  WithClause: "own",
  InferClause: "own",
  OnConflictClause: "own",
  CTESearchClause: "own",
  CTECycleClause: "own",
  CommonTableExpr: "own",
  JsonKeyValue: ["child", "key"],
  JsonObjectConstructor: "own",
  JsonArrayConstructor: "own",
  JsonArrayQueryConstructor: "own",
  JsonAggConstructor: "own",
  JsonObjectAgg: ["child", "constructor"],
  JsonArrayAgg: ["child", "constructor"],
  PartitionElem: "own",
  PartitionSpec: "own",
  PartitionBoundSpec: "own",
  PartitionRangeDatum: "own",
};

export function exprLocation(expr: Value): number {
  if (expr === null || expr === undefined) {
    return -1;
  }

  if (Array.isArray(expr)) {
    for (const item of expr) {
      const location = exprLocation(item);

      if (location >= 0) {
        return location;
      }
    }

    return -1;
  }

  if (expr.type === "TypeCast") {
    const location = leftmost(exprLocation(expr.arg), expr.typeName.location);
    return leftmost(location, expr.location);
  }

  const rule = RULES[expr.type];

  if (rule === undefined) {
    return -1;
  }

  if (rule === "own") {
    return expr.location;
  }

  const [kind, field] = rule;

  switch (kind) {
    case "child":
      return exprLocation(expr[field]);
    case "childFirst":
      return leftmost(exprLocation(expr[field]), expr.location);
    case "leftmost":
      return leftmost(expr.location, exprLocation(expr[field]));
  }
}

function leftmost(first: number, second: number): number {
  if (first < 0) {
    return second;
  }

  if (second < 0) {
    return first;
  }

  return Math.min(first, second);
}
