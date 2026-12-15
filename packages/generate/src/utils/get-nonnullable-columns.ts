import { assertNever } from "@ts-safeql/shared";
import * as LibPgQueryAST from "@ts-safeql/sql-ast";
import { selectReturnsExactlyOneRow } from "./scalar-subquery-row-count";

const nonNullFunctions: Set<string> = new Set([
  "count",
  "now",
  "abs",
  "ceil",
  "floor",
  "round",
  "sqrt",
  "cbrt",
  "exp",
  "log",
  "log10",
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "radians",
  "degrees",
  "length",
  "trim",
  "lower",
  "upper",
  "ascii",
  "concat",
  "concat_ws",
  "lpad",
  "rpad",
  "initcap",
  "left",
  "right",
  "cdat",
  "chr",
  "strpos",
  "substr",
  "translate",
  "current_date",
  "current_time",
  "current_timestamp",
  "localtime",
  "localtimestamp",
  "uuid_generate_v1",
  "uuid_generate_v4",
  "pi",
  "random",
  "exists",
  "row_number",
  "current_schema",
  "current_schemas",
  "inet_server_addr",
  "inet_server_port",
  "isfinite",
  "isnan",
  "pg_backend_pid",
  "pg_blocking_pids",
  "pg_cancel_backend",
  "pg_is_in_recovery",
  "pg_postmaster_start_time",
  "pg_relation_size",
  "pg_total_relation_size",
  "timeofday",
  "similar_to_escape",
]);

function concatStringNodes(nodes: LibPgQueryAST.Node[] | undefined): string {
  return (
    nodes
      ?.map((x) => x.String?.sval)
      .filter(Boolean)
      .join(".") ?? ""
  );
}

export function isColumnNonNullable(params: {
  val: LibPgQueryAST.Node | undefined;
  root: LibPgQueryAST.ParseResult;
  aggregateNames: Set<string> | undefined;
  resolveColumnRefNonNull: ((columnRef: LibPgQueryAST.ColumnRef) => boolean) | undefined;
}): boolean {
  const { val, root, aggregateNames, resolveColumnRefNonNull } = params;

  if (val === undefined) {
    return false;
  }

  if (val.NullTest) {
    return true;
  }

  if (val.BoolExpr?.boolop === LibPgQueryAST.BoolExprType.NOT_EXPR) {
    return true;
  }

  if (val.A_Const) {
    return val.A_Const.isnull !== true;
  }

  if (val.FuncCall) {
    const functionName = concatStringNodes(val.FuncCall.funcname);
    return nonNullFunctions.has(functionName.toLowerCase());
  }

  if (val.TypeCast?.arg) {
    return isColumnNonNullable({
      val: val.TypeCast.arg,
      root,
      aggregateNames,
      resolveColumnRefNonNull,
    });
  }

  if (val.SubLink) {
    switch (val.SubLink.subLinkType) {
      case LibPgQueryAST.SubLinkType.EXISTS_SUBLINK:
        return true;

      case LibPgQueryAST.SubLinkType.ARRAY_SUBLINK:
        return true;

      case LibPgQueryAST.SubLinkType.ALL_SUBLINK:
      case LibPgQueryAST.SubLinkType.ANY_SUBLINK:
      case LibPgQueryAST.SubLinkType.ROWCOMPARE_SUBLINK:
      case LibPgQueryAST.SubLinkType.EXPR_SUBLINK: {
        const innerSelect = val.SubLink.subselect?.SelectStmt;

        if (
          innerSelect === undefined ||
          aggregateNames === undefined ||
          !selectReturnsExactlyOneRow(innerSelect, aggregateNames)
        ) {
          return false;
        }

        const expression = innerSelect.targetList?.[0]?.ResTarget?.val;

        // The subquery has its own scope, so the outer resolveColumnRefNonNull does not apply.
        return (
          expression !== undefined &&
          isColumnNonNullable({
            val: expression,
            root,
            aggregateNames,
            resolveColumnRefNonNull: undefined,
          })
        );
      }

      case LibPgQueryAST.SubLinkType.MULTIEXPR_SUBLINK:
      case LibPgQueryAST.SubLinkType.CTE_SUBLINK:
        return isColumnNonNullable({
          val: val.SubLink.subselect,
          root,
          aggregateNames,
          resolveColumnRefNonNull: undefined,
        });

      case LibPgQueryAST.SubLinkType.SUB_LINK_TYPE_UNDEFINED:
      case LibPgQueryAST.SubLinkType.UNRECOGNIZED:
        return false;

      default:
        assertNever(val.SubLink.subLinkType);
    }
  }

  if (val.A_Expr?.kind === LibPgQueryAST.AExprKind.AEXPR_SIMILAR) {
    return true;
  }

  if (val.A_Expr?.kind === LibPgQueryAST.AExprKind.AEXPR_LIKE) {
    return true;
  }

  if (val.A_Expr?.kind === LibPgQueryAST.AExprKind.AEXPR_OP) {
    // These return NULL for a missing key, even when both operands are non-null.
    if (["->>", "#>>"].includes(concatStringNodes(val.A_Expr.name))) {
      return false;
    }

    return (
      isColumnNonNullable({
        val: val.A_Expr.lexpr,
        root,
        aggregateNames,
        resolveColumnRefNonNull,
      }) &&
      isColumnNonNullable({ val: val.A_Expr.rexpr, root, aggregateNames, resolveColumnRefNonNull })
    );
  }

  if (val.CaseExpr) {
    if (val.CaseExpr.defresult === undefined) {
      return false;
    }

    for (const when of val.CaseExpr.args) {
      if (
        !isColumnNonNullable({
          val: when.CaseWhen?.result,
          root,
          aggregateNames,
          resolveColumnRefNonNull,
        })
      ) {
        return false;
      }
    }

    return isColumnNonNullable({
      val: val.CaseExpr.defresult,
      root,
      aggregateNames,
      resolveColumnRefNonNull,
    });
  }

  if (val.ColumnRef) {
    if (resolveColumnRefNonNull?.(val.ColumnRef)) {
      return true;
    }

    const refColumnName = concatStringNodes(val.ColumnRef.fields);

    for (const stmt of root.stmts) {
      if (stmt?.stmt?.SelectStmt?.whereClause) {
        const whereClause = stmt.stmt.SelectStmt.whereClause;
        const whereClauseColumnName = concatStringNodes(
          whereClause.NullTest?.arg?.ColumnRef?.fields,
        );

        if (
          whereClause.NullTest?.nulltesttype === LibPgQueryAST.NullTestType.IS_NOT_NULL &&
          whereClauseColumnName === refColumnName
        ) {
          return true;
        }
      }
    }
  }

  if (val.CoalesceExpr) {
    for (const arg of val.CoalesceExpr.args) {
      if (isColumnNonNullable({ val: arg, root, aggregateNames, resolveColumnRefNonNull })) {
        return true;
      }
    }
  }

  if (val.MinMaxExpr) {
    for (const arg of val.MinMaxExpr.args) {
      if (isColumnNonNullable({ val: arg, root, aggregateNames, resolveColumnRefNonNull })) {
        return true;
      }
    }
  }

  if (val.A_ArrayExpr) {
    // TODO: should we check the array elements?
    return true;
  }

  if (val.SelectStmt) {
    const nonNullableColumnsInSubStmt = getNonNullableColumnsInSelectStmt(
      val.SelectStmt,
      root,
      aggregateNames,
    );

    return nonNullableColumnsInSubStmt.size > 0;
  }

  return false;
}

function getNodeName(node: LibPgQueryAST.Node | undefined): string {
  if (node?.ColumnRef !== undefined) {
    return concatStringNodes(node.ColumnRef.fields);
  }

  if (node?.NullTest) {
    return getNodeName(node.NullTest.arg);
  }

  if (node?.A_Const?.boolval !== undefined) {
    return "bool";
  }

  if (node?.TypeCast !== undefined) {
    const typeName = concatStringNodes(node.TypeCast.typeName?.names);

    if (typeName === "pg_catalog.interval") {
      return "interval";
    }

    if (node.TypeCast.arg) {
      return getNodeName(node.TypeCast.arg);
    }

    return typeName.replace(/^pg_catalog\./, "");
  }

  if (node?.FuncCall?.funcname !== undefined) {
    return concatStringNodes(node.FuncCall.funcname);
  }

  if (node?.SubLink?.subLinkType === LibPgQueryAST.SubLinkType.EXISTS_SUBLINK) {
    return "exists";
  }

  if (node?.SubLink?.subLinkType === LibPgQueryAST.SubLinkType.ARRAY_SUBLINK) {
    return "array";
  }

  if (node?.SubLink?.subselect?.SelectStmt?.targetList !== undefined) {
    const subSelectTargetList = node.SubLink.subselect.SelectStmt.targetList;
    if (subSelectTargetList?.[0].ResTarget !== undefined) {
      return getTargetName(subSelectTargetList[0].ResTarget);
    }
  }

  if (node?.A_ArrayExpr !== undefined) {
    return "array";
  }

  if (node?.CaseExpr !== undefined) {
    return "case";
  }

  if (node?.CoalesceExpr !== undefined) {
    return "coalesce";
  }

  if (node?.MinMaxExpr !== undefined) {
    return node.MinMaxExpr.op === LibPgQueryAST.MinMaxOp.IS_GREATEST ? "greatest" : "least";
  }

  return "?column?";
}

function getTargetName(target: LibPgQueryAST.ResTarget): string {
  return target.name ?? getNodeName(target.val);
}

// The name PostgreSQL gives the target's column, when it's an alias or a column reference.
export function getTargetOutputName(target: LibPgQueryAST.ResTarget): string | undefined {
  return target.name ?? target.val?.ColumnRef?.fields?.at(-1)?.String?.sval;
}

export function getOutputColumnKey(
  alias: string | undefined,
  value: LibPgQueryAST.Node | undefined,
): string {
  if (alias !== undefined) {
    return alias;
  }

  return getNodeName(value);
}

function addColumnRef(nonNullableColumns: Set<string>, node: LibPgQueryAST.Node | undefined) {
  if (node?.ColumnRef?.fields !== undefined) {
    nonNullableColumns.add(concatStringNodes(node.ColumnRef.fields));
  }
}

function addColumnRefsFromEqualityExpr(
  nonNullableColumns: Set<string>,
  node: LibPgQueryAST.Node | undefined,
) {
  if (node?.BoolExpr?.boolop === LibPgQueryAST.BoolExprType.AND_EXPR) {
    for (const arg of node.BoolExpr.args) {
      addColumnRefsFromEqualityExpr(nonNullableColumns, arg);
    }
    return;
  }

  if (node?.A_Expr?.kind !== LibPgQueryAST.AExprKind.AEXPR_OP) {
    return;
  }

  if (concatStringNodes(node.A_Expr.name) !== "=") {
    return;
  }

  addColumnRef(nonNullableColumns, node.A_Expr.lexpr);
  addColumnRef(nonNullableColumns, node.A_Expr.rexpr);
}

function addNonNullableColumnsFromSubselect(
  nonNullableColumns: Set<string>,
  node: LibPgQueryAST.Node,
  root: LibPgQueryAST.ParseResult,
  aggregateNames: Set<string> | undefined,
) {
  const select = node.RangeSubselect?.subquery?.SelectStmt;

  if (select === undefined) {
    return;
  }

  const nonNullableSelectColumns = isSetOperation(select)
    ? undefined
    : getNonNullableColumnsInSelectStmt(select, root, aggregateNames);

  // Only the subquery's own output columns reach the parent scope, under their output names, never a fact about one of
  // its sources.
  for (const output of nonNullableSelectColumns === undefined
    ? getSelectOutputs(select, root, aggregateNames)
    : getPlainSelectOutputs(select, nonNullableSelectColumns)) {
    if (output.isNonNull && output.name !== undefined) {
      nonNullableColumns.add(output.name);
    }
  }

  // A star's output names aren't known here, so with a star every unqualified name may be one.
  if (nonNullableSelectColumns !== undefined && select.targetList?.some(isStarTarget) === true) {
    for (const name of nonNullableSelectColumns) {
      if (!name.includes(".")) {
        nonNullableColumns.add(name);
      }
    }
  }
}

function isSetOperation(select: LibPgQueryAST.SelectStmt): boolean {
  return select.larg !== undefined && select.rarg !== undefined;
}

function isStarTarget(target: LibPgQueryAST.Node): boolean {
  return (
    target.ResTarget?.val?.ColumnRef?.fields?.some((field) => field.A_Star !== undefined) === true
  );
}

// A select's output columns by position. A set operation's are matched by position across its branches: an `EXCEPT`
// column is non-null when it is in the first branch, and a `UNION` or `INTERSECT` one when it is in both. With a star in
// a branch, the positions aren't known, so none is non-null.
function getSelectOutputs(
  select: LibPgQueryAST.SelectStmt,
  root: LibPgQueryAST.ParseResult,
  aggregateNames: Set<string> | undefined,
): SelectOutput[] {
  if (select.larg === undefined || select.rarg === undefined) {
    return getPlainSelectOutputs(
      select,
      getNonNullableColumnsInSelectStmt(select, root, aggregateNames),
    );
  }

  const left = getSelectOutputs(select.larg, root, aggregateNames);
  const right = getSelectOutputs(select.rarg, root, aggregateNames);
  const hasStar = [...left, ...right].some((output) => output.isStar);

  return left.map((output, index) => ({
    ...output,
    isNonNull:
      !hasStar &&
      (select.op === LibPgQueryAST.SetOperation.SETOP_EXCEPT
        ? output.isNonNull
        : output.isNonNull && right[index]?.isNonNull === true),
  }));
}

type SelectOutput = { name: string | undefined; isNonNull: boolean; isStar: boolean };

// An unaliased qualified column has no output name to pass up: a fact about `v.x` stays with `v`, as a bare `x` would
// match any outer `x`.
function getPlainSelectOutputs(
  select: LibPgQueryAST.SelectStmt,
  nonNullableSelectColumns: Set<string>,
): SelectOutput[] {
  return (select.targetList ?? []).map((target) => ({
    name:
      target.ResTarget === undefined ||
      (target.ResTarget.name === undefined &&
        (target.ResTarget.val?.ColumnRef?.fields?.length ?? 0) > 1)
        ? undefined
        : (getTargetOutputName(target.ResTarget) ?? getTargetName(target.ResTarget)),
    isNonNull:
      target.ResTarget !== undefined &&
      nonNullableSelectColumns.has(getTargetName(target.ResTarget)),
    isStar: isStarTarget(target),
  }));
}

function addNonNullableColumnsFromFromNode(
  nonNullableColumns: Set<string>,
  node: LibPgQueryAST.Node,
  root: LibPgQueryAST.ParseResult,
  isNullable: boolean,
  aggregateNames: Set<string> | undefined,
) {
  if (!isNullable) {
    addNonNullableColumnsFromSubselect(nonNullableColumns, node, root, aggregateNames);
  }

  const joinExpr = node.JoinExpr;

  if (joinExpr === undefined) {
    return;
  }

  // An aliased join hides its inputs' names, so a fact about one of its sources stays inside it.
  if (joinExpr.alias !== undefined) {
    const joinColumns = new Set<string>();

    addNonNullableColumnsFromFromNode(
      joinColumns,
      { JoinExpr: { ...joinExpr, alias: undefined } },
      root,
      isNullable,
      aggregateNames,
    );

    for (const name of joinColumns) {
      if (!name.includes(".")) {
        nonNullableColumns.add(name);
      }
    }

    return;
  }

  switch (joinExpr.jointype) {
    case LibPgQueryAST.JoinType.JOIN_TYPE_UNDEFINED:
    case LibPgQueryAST.JoinType.JOIN_INNER:
    case LibPgQueryAST.JoinType.JOIN_SEMI:
    case LibPgQueryAST.JoinType.JOIN_UNIQUE_INNER:
      if (!isNullable) {
        addColumnRefsFromEqualityExpr(nonNullableColumns, joinExpr.quals);

        // An inner join USING a column keeps only rows where it's equal on both sides, so it's null on neither.
        for (const column of joinExpr.usingClause ?? []) {
          const columnName = column.String?.sval ?? "";

          for (const source of [
            ...getUsingColumnSourceNames(joinExpr.larg, columnName),
            ...getUsingColumnSourceNames(joinExpr.rarg, columnName),
          ]) {
            nonNullableColumns.add(`${source}.${columnName}`);
          }
        }
      }

      if (joinExpr.larg !== undefined) {
        addNonNullableColumnsFromFromNode(
          nonNullableColumns,
          joinExpr.larg,
          root,
          isNullable,
          aggregateNames,
        );
      }

      if (joinExpr.rarg !== undefined) {
        addNonNullableColumnsFromFromNode(
          nonNullableColumns,
          joinExpr.rarg,
          root,
          isNullable,
          aggregateNames,
        );
      }

      break;

    case LibPgQueryAST.JoinType.JOIN_LEFT:
    case LibPgQueryAST.JoinType.JOIN_ANTI:
    case LibPgQueryAST.JoinType.JOIN_UNIQUE_OUTER:
      if (joinExpr.larg !== undefined) {
        addNonNullableColumnsFromFromNode(
          nonNullableColumns,
          joinExpr.larg,
          root,
          isNullable,
          aggregateNames,
        );
      }

      if (joinExpr.rarg !== undefined) {
        addNonNullableColumnsFromFromNode(
          nonNullableColumns,
          joinExpr.rarg,
          root,
          true,
          aggregateNames,
        );
      }

      break;

    case LibPgQueryAST.JoinType.JOIN_RIGHT:
      if (joinExpr.larg !== undefined) {
        addNonNullableColumnsFromFromNode(
          nonNullableColumns,
          joinExpr.larg,
          root,
          true,
          aggregateNames,
        );
      }

      if (joinExpr.rarg !== undefined) {
        addNonNullableColumnsFromFromNode(
          nonNullableColumns,
          joinExpr.rarg,
          root,
          isNullable,
          aggregateNames,
        );
      }

      break;

    case LibPgQueryAST.JoinType.JOIN_FULL:
    case LibPgQueryAST.JoinType.UNRECOGNIZED:
      if (joinExpr.larg !== undefined) {
        addNonNullableColumnsFromFromNode(
          nonNullableColumns,
          joinExpr.larg,
          root,
          true,
          aggregateNames,
        );
      }

      if (joinExpr.rarg !== undefined) {
        addNonNullableColumnsFromFromNode(
          nonNullableColumns,
          joinExpr.rarg,
          root,
          true,
          aggregateNames,
        );
      }

      break;

    default:
      assertNever(joinExpr.jointype);
  }
}

// The sources whose `column` a USING join on it compares. A nested join that merged the column with its own USING
// takes it from its left side for a LEFT join, its right side for a RIGHT join, and coalesces both for a FULL join.
function getUsingColumnSourceNames(node: LibPgQueryAST.Node | undefined, column: string): string[] {
  const joinExpr = node?.JoinExpr;

  if (joinExpr !== undefined) {
    return joinExpr.alias === undefined
      ? getUsingColumnSides(joinExpr, column).flatMap((side) =>
          getUsingColumnSourceNames(side, column),
        )
      : [joinExpr.alias.aliasname];
  }

  const name =
    node?.RangeVar?.alias?.aliasname ??
    node?.RangeVar?.relname ??
    node?.RangeSubselect?.alias?.aliasname ??
    node?.RangeFunction?.alias?.aliasname;

  return name === undefined ? [] : [name];
}

function getUsingColumnSides(
  joinExpr: LibPgQueryAST.JoinExpr,
  column: string,
): (LibPgQueryAST.Node | undefined)[] {
  if (
    !joinExpr.isNatural &&
    joinExpr.usingClause?.some((x) => x.String?.sval === column) !== true
  ) {
    return [joinExpr.larg, joinExpr.rarg];
  }

  switch (joinExpr.jointype) {
    case LibPgQueryAST.JoinType.JOIN_LEFT:
      return [joinExpr.larg];
    case LibPgQueryAST.JoinType.JOIN_RIGHT:
      return [joinExpr.rarg];
    case LibPgQueryAST.JoinType.JOIN_FULL:
      return [];
    default:
      return [joinExpr.larg, joinExpr.rarg];
  }
}

function addNonNullableTargetAliases(
  nonNullableColumns: Set<string>,
  targetList: LibPgQueryAST.Node[],
) {
  for (const target of targetList) {
    const colRef = target.ResTarget?.val?.ColumnRef;

    if (colRef?.fields === undefined || target.ResTarget === undefined) {
      continue;
    }

    const columnName = concatStringNodes(colRef.fields);

    if (nonNullableColumns.has(columnName)) {
      nonNullableColumns.add(getTargetName(target.ResTarget));
    }
  }
}

function getNonNullableColumnsInSelectStmt(
  stmt: LibPgQueryAST.SelectStmt,
  root: LibPgQueryAST.ParseResult,
  aggregateNames: Set<string> | undefined,
): Set<string> {
  const nonNullableColumns = new Set<string>();

  const targetList = [
    ...(stmt.targetList ?? []),
    ...(stmt.larg?.targetList ?? []),
    ...(stmt.rarg?.targetList ?? []),
  ];

  const targetNames = new Set<string>();

  for (const target of targetList) {
    if (target.ResTarget) {
      targetNames.add(getTargetName(target.ResTarget));
    }

    if (
      target.ResTarget &&
      isColumnNonNullable({
        val: target.ResTarget.val,
        root,
        aggregateNames,
        resolveColumnRefNonNull: undefined,
      })
    ) {
      nonNullableColumns.add(getTargetName(target.ResTarget));
    }
  }

  if (stmt.whereClause) {
    if (stmt.whereClause.NullTest?.nulltesttype === LibPgQueryAST.NullTestType.IS_NOT_NULL) {
      const colRef = stmt.whereClause.NullTest.arg?.ColumnRef;
      const whereClauseName = concatStringNodes(colRef?.fields);

      switch (true) {
        case targetNames.has(whereClauseName):
          nonNullableColumns.add(whereClauseName);
          break;
        case targetNames.has(colRef?.fields?.at(-1)?.String?.sval ?? ""):
          nonNullableColumns.add(colRef?.fields?.at(-1)?.String?.sval ?? "");
          break;
        default:
          nonNullableColumns.add(whereClauseName);
          break;
      }
    }

    if (stmt.whereClause.BoolExpr?.boolop === LibPgQueryAST.BoolExprType.AND_EXPR) {
      for (const arg of stmt.whereClause.BoolExpr.args) {
        if (
          arg.NullTest?.nulltesttype === LibPgQueryAST.NullTestType.IS_NOT_NULL &&
          arg.NullTest.arg?.ColumnRef?.fields
        ) {
          nonNullableColumns.add(concatStringNodes(arg.NullTest.arg.ColumnRef.fields));
        }
      }
    }

    addColumnRefsFromEqualityExpr(nonNullableColumns, stmt.whereClause);
  }

  for (const from of stmt.fromClause ?? []) {
    addNonNullableColumnsFromFromNode(nonNullableColumns, from, root, false, aggregateNames);
  }

  addNonNullableTargetAliases(nonNullableColumns, targetList);

  return nonNullableColumns;
}

export function getNonNullableColumns(
  root: LibPgQueryAST.ParseResult,
  options?: { aggregateNames?: Set<string> },
): Set<string> {
  const aggregateNames = options?.aggregateNames;

  for (const stmt of root.stmts) {
    if (stmt.stmt?.SelectStmt) {
      return getNonNullableColumnsInSelectStmt(stmt.stmt.SelectStmt, root, aggregateNames);
    }
  }

  return new Set();
}
