/*
 * Follows the helper functions at the end of src/backend/parser/gram.y of PostgreSQL 19.
 *
 * Portions Copyright (c) 1996-2026, PostgreSQL Global Development Group
 * Portions Copyright (c) 1994, Regents of the University of California
 */
import { GrammarError } from "./errors";
import {
  AEXPR_OP,
  AND_EXPR,
  CAS_DEFERRABLE,
  CAS_ENFORCED,
  CAS_INITIALLY_DEFERRED,
  CAS_NO_INHERIT,
  CAS_NOT_ENFORCED,
  CAS_NOT_VALID,
  CTEMaterializeDefault,
  FUNC_PARAM_DEFAULT,
  FUNC_PARAM_IN,
  FUNC_PARAM_OUT,
  FUNC_PARAM_TABLE,
  FUNC_PARAM_VARIADIC,
  LIMIT_OPTION_WITH_TIES,
  LockWaitSkip,
  NOT_EXPR,
  OR_EXPR,
  PARTITION_STRATEGY_HASH,
  PARTITION_STRATEGY_LIST,
  PARTITION_STRATEGY_RANGE,
  PUBLICATION_ALL_SEQUENCES,
  PUBLICATION_ALL_TABLES,
  PUBLICATIONOBJ_CONTINUATION,
  PUBLICATIONOBJ_TABLE,
  PUBLICATIONOBJ_TABLES_IN_CUR_SCHEMA,
  PUBLICATIONOBJ_TABLES_IN_SCHEMA,
} from "./generated/constants";
import { exprLocation } from "./expr-location";
import {
  makeBoolExpr,
  makeConst,
  makeRangeVar,
  makeSimpleA_Expr,
  makeStringConst,
  makeTypeNameFromNameList,
} from "./makefuncs";
import {
  type List,
  type Node,
  type Value,
  isA,
  lappend,
  lcons,
  linitial,
  list_concat,
  list_copy_tail,
  list_length,
  list_make1,
  list_make2,
  list_truncate,
  llast,
  lsecond,
  lthird,
  makeInteger,
  makeNode,
  makeString,
  strVal,
} from "./nodes";
import { ereport, errcode, errmsg, parser_errposition, parser_yyerror } from "./report";

export * from "./makefuncs";
export * from "./nodes";
export * from "./report";

type Reference = readonly [target: Value, field: string];

export interface GrammarContext {
  parsetree: List;
}

export function INTERVAL_MASK(field: number): number {
  return 1 << field;
}

const ERROR = 21;

export function makeRawStmt(stmt: Value, stmtLocation: number): Node {
  const rs = makeNode("RawStmt");
  rs.stmt = stmt;
  rs.stmt_location = stmtLocation;
  rs.stmt_len = 0;
  return rs;
}

export function updateRawStmtEnd(rs: Node, endLocation: number): void {
  if (rs.stmt_len > 0) {
    return;
  }

  rs.stmt_len = endLocation - rs.stmt_location;
}

export function makeColumnRef(colname: string, indirection: List, location: number): Node {
  const c = makeNode("ColumnRef");
  let nfields = 0;
  c.location = location;

  for (const [index, item] of (indirection ?? []).entries()) {
    if (isA(item, "A_Indices")) {
      const i = makeNode("A_Indirection");

      if (nfields === 0) {
        c.fields = list_make1(makeString(colname));
        i.indirection = check_indirection(indirection);
      } else {
        i.indirection = check_indirection(list_copy_tail(indirection, nfields));
        c.fields = lcons(makeString(colname), list_truncate(indirection, nfields));
      }

      i.arg = c;
      return i;
    }

    if (isA(item, "A_Star") && index + 1 < indirection!.length) {
      parser_yyerror('improper use of "*"');
    }

    nfields++;
  }

  c.fields = lcons(makeString(colname), indirection);
  return c;
}

export function makeTypeCast(arg: Value, typename: Node, location: number): Node {
  const n = makeNode("TypeCast");
  n.arg = arg;
  n.typeName = typename;
  n.location = location;
  return n;
}

export function makeStringConstCast(str: string, location: number, typename: Node): Node {
  return makeTypeCast(makeStringConst(str, location), typename, -1);
}

export function makeIntConst(val: number | boolean, location: number): Node {
  return makeConst({ type: "Integer", ival: Number(val) }, location);
}

export function makeFloatConst(str: string, location: number): Node {
  return makeConst({ type: "Float", fval: str }, location);
}

export function makeBoolAConst(state: boolean, location: number): Node {
  return makeConst({ type: "Boolean", boolval: state }, location);
}

export function makeBitStringConst(str: string, location: number): Node {
  return makeConst({ type: "BitString", bsval: str }, location);
}

export function makeNullAConst(location: number): Node {
  const n = makeNode("A_Const");
  n.isnull = true;
  n.location = location;
  return n;
}

export function makeAConst(v: Node, location: number): Node {
  if (v.type === "Float") {
    return makeFloatConst(v.fval, location);
  }

  return makeIntConst(v.ival, location);
}

export function makeRoleSpec(type: number, location: number): Node {
  const spec = makeNode("RoleSpec");
  spec.roletype = type;
  spec.location = location;
  return spec;
}

function check_qualified_name(names: List): void {
  for (const item of names ?? []) {
    if (!isA(item, "String")) {
      parser_yyerror("syntax error");
    }
  }
}

export function check_func_name(names: List): List {
  check_qualified_name(names);
  return names;
}

export function check_indirection(indirection: List): List {
  (indirection ?? []).forEach((item, index) => {
    if (isA(item, "A_Star") && index + 1 < indirection!.length) {
      parser_yyerror('improper use of "*"');
    }
  });

  return indirection;
}

export function extractArgTypes(parameters: List): List {
  let result: List = null;

  for (const p of parameters ?? []) {
    if (p.mode !== FUNC_PARAM_OUT && p.mode !== FUNC_PARAM_TABLE) {
      result = lappend(result, p.argType);
    }
  }

  return result;
}

export function extractAggrArgTypes(aggrargs: Value[]): List {
  return extractArgTypes(linitial(aggrargs));
}

export function makeOrderedSetArgs(directargs: Value[], orderedargs: Value[]): Value[] {
  const lastd = llast(directargs);
  let ordered: List = orderedargs;

  if (lastd.mode === FUNC_PARAM_VARIADIC) {
    const firsto = linitial(orderedargs);

    if (
      list_length(orderedargs) !== 1 ||
      firsto.mode !== FUNC_PARAM_VARIADIC ||
      !isEqualNode(lastd.argType, firsto.argType)
    ) {
      ereport(
        ERROR,
        errcode("ERRCODE_FEATURE_NOT_SUPPORTED"),
        errmsg(
          "an ordered-set aggregate with a VARIADIC direct argument must have one VARIADIC aggregated argument of the same data type",
        ),
        parser_errposition(firsto.location),
      );
    }

    ordered = null;
  }

  const ndirectargs = makeInteger(list_length(directargs));
  return list_make2(list_concat(directargs, ordered), ndirectargs);
}

export function insertSelectOptions(
  stmt: Node,
  sortClause: List,
  lockingClause: List,
  limitClause: Value,
  withClause: Value,
): void {
  if (sortClause !== null) {
    if (stmt.sortClause !== null) {
      syntaxError("multiple ORDER BY clauses not allowed", exprLocation(sortClause));
    }

    stmt.sortClause = sortClause;
  }

  stmt.lockingClause = list_concat(stmt.lockingClause, lockingClause);

  if (limitClause && limitClause.limitOffset) {
    if (stmt.limitOffset !== null) {
      syntaxError("multiple OFFSET clauses not allowed", limitClause.offsetLoc);
    }

    stmt.limitOffset = limitClause.limitOffset;
  }

  if (limitClause && limitClause.limitCount) {
    if (stmt.limitCount !== null) {
      syntaxError("multiple LIMIT clauses not allowed", limitClause.countLoc);
    }

    stmt.limitCount = limitClause.limitCount;
  }

  if (limitClause) {
    const withTies = limitClause.limitOption === LIMIT_OPTION_WITH_TIES;

    if (stmt.sortClause === null && withTies) {
      syntaxError("WITH TIES cannot be specified without ORDER BY clause", limitClause.optionLoc);
    }

    if (withTies && stmt.lockingClause !== null) {
      for (const lock of stmt.lockingClause) {
        if (lock.waitPolicy === LockWaitSkip) {
          syntaxError(
            "SKIP LOCKED and WITH TIES options cannot be used together",
            limitClause.optionLoc,
          );
        }
      }
    }

    stmt.limitOption = limitClause.limitOption;
  }

  if (withClause) {
    if (stmt.withClause !== null) {
      syntaxError("multiple WITH clauses not allowed", exprLocation(withClause));
    }

    stmt.withClause = withClause;
  }
}

export function makeSetOp(op: number, all: boolean, larg: Value, rarg: Value): Node {
  const n = makeNode("SelectStmt");
  n.op = op;
  n.all = all;
  n.larg = larg;
  n.rarg = rarg;
  return n;
}

export function SystemFuncName(name: string): Value[] {
  return list_make2(makeString("pg_catalog"), makeString(name));
}

export function SystemTypeName(name: string): Node {
  return makeTypeNameFromNameList(list_make2(makeString("pg_catalog"), makeString(name)));
}

export function doNegate(n: Value, location: number): Node {
  if (isA(n, "A_Const")) {
    n.location = location;

    if (isA(n.val.node, "Integer")) {
      n.val.node.ival = -n.val.node.ival;
      return n;
    }

    if (isA(n.val.node, "Float")) {
      doNegateFloat(n.val.node);
      return n;
    }
  }

  return makeSimpleA_Expr(AEXPR_OP, "-", null, n, location);
}

export function doNegateFloat(v: Node): void {
  const oldval = v.fval.startsWith("+") ? v.fval.slice(1) : v.fval;
  v.fval = oldval.startsWith("-") ? oldval.slice(1) : `-${oldval}`;
}

export function makeAndExpr(lexpr: Value, rexpr: Value, location: number): Node {
  if (isA(lexpr, "BoolExpr") && lexpr.boolop === AND_EXPR) {
    lexpr.args = lappend(lexpr.args, rexpr);
    return lexpr;
  }

  return makeBoolExpr(AND_EXPR, list_make2(lexpr, rexpr), location);
}

export function makeOrExpr(lexpr: Value, rexpr: Value, location: number): Node {
  if (isA(lexpr, "BoolExpr") && lexpr.boolop === OR_EXPR) {
    lexpr.args = lappend(lexpr.args, rexpr);
    return lexpr;
  }

  return makeBoolExpr(OR_EXPR, list_make2(lexpr, rexpr), location);
}

export function makeNotExpr(expr: Value, location: number): Node {
  return makeBoolExpr(NOT_EXPR, list_make1(expr), location);
}

export function makeAArrayExpr(elements: List, location: number, locationEnd: number): Node {
  const n = makeNode("A_ArrayExpr");
  n.elements = elements;
  n.location = location;
  n.list_start = location;
  n.list_end = locationEnd;
  return n;
}

export function makeSQLValueFunction(op: number, typmod: number, location: number): Node {
  const svf = makeNode("SQLValueFunction");
  svf.op = op;
  svf.typmod = typmod;
  svf.location = location;
  return svf;
}

export function makeXmlExpr(
  op: number,
  name: string | null,
  namedArgs: List,
  args: List,
  location: number,
): Node {
  const x = makeNode("XmlExpr");
  x.op = op;
  x.name = name;
  x.named_args = namedArgs;
  x.args = args;
  x.location = location;
  return x;
}

export function mergeTableFuncParameters(funcArgs: List, columns: List): List {
  for (const p of funcArgs ?? []) {
    if (
      p.mode !== FUNC_PARAM_DEFAULT &&
      p.mode !== FUNC_PARAM_IN &&
      p.mode !== FUNC_PARAM_VARIADIC
    ) {
      syntaxError("OUT and INOUT arguments aren't allowed in TABLE functions", p.location);
    }
  }

  return list_concat(funcArgs, columns);
}

export function TableFuncTypeName(columns: Value[]): Node {
  const result =
    list_length(columns) === 1
      ? structuredClone(linitial(columns).argType)
      : SystemTypeName("record");

  result.setof = true;
  return result;
}

export function makeRangeVarFromAnyName(names: Value[], position: number): Node {
  const r = makeNode("RangeVar");

  switch (list_length(names)) {
    case 1:
      r.relname = strVal(linitial(names));
      break;
    case 2:
      r.schemaname = strVal(linitial(names));
      r.relname = strVal(lsecond(names));
      break;
    case 3:
      r.catalogname = strVal(linitial(names));
      r.schemaname = strVal(lsecond(names));
      r.relname = strVal(lthird(names));
      break;
    default:
      syntaxError(
        `improper qualified name (too many dotted names): ${nameListToString(names)}`,
        position,
      );
  }

  r.relpersistence = "p";
  r.location = position;
  return r;
}

export function makeRangeVarFromQualifiedName(
  name: string,
  namelist: Value[],
  location: number,
): Node {
  check_qualified_name(namelist);
  const r = makeRangeVar(null, null, location);

  switch (list_length(namelist)) {
    case 1:
      r.schemaname = name;
      r.relname = strVal(linitial(namelist));
      break;
    case 2:
      r.catalogname = name;
      r.schemaname = strVal(linitial(namelist));
      r.relname = strVal(lsecond(namelist));
      break;
    default:
      syntaxError(
        `improper qualified name (too many dotted names): ${nameListToString([makeString(name), ...namelist])}`,
        location,
      );
  }

  return r;
}

export function SplitColQualList(
  qualList: List,
  constraintList: Reference,
  collClause: Reference,
): void {
  let collation: Node | null = null;
  const constraints: Value[] = [];

  for (const n of qualList ?? []) {
    if (isA(n, "Constraint")) {
      constraints.push(n);
      continue;
    }

    if (collation !== null) {
      syntaxError("multiple COLLATE clauses not allowed", n.location);
    }

    collation = n;
  }

  assign(collClause, collation);
  assign(constraintList, constraints.length === 0 ? null : constraints);
}

export function processCASbits(
  casBits: number,
  location: number,
  constrType: string,
  deferrable: Reference | null,
  initdeferred: Reference | null,
  isEnforced: Reference | null,
  notValid: Reference | null,
  noInherit: Reference | null,
): void {
  assign(deferrable, false);
  assign(initdeferred, false);
  assign(notValid, false);
  assign(isEnforced, true);

  const mark = (bits: number, target: Reference | null, value: boolean, label: string): void => {
    if ((casBits & bits) === 0) {
      return;
    }

    if (target === null) {
      ereport(
        ERROR,
        errcode("ERRCODE_FEATURE_NOT_SUPPORTED"),
        errmsg(`%s constraints cannot be marked ${label}`, constrType),
        parser_errposition(location),
      );
    }

    assign(target, value);
  };

  mark(CAS_DEFERRABLE | CAS_INITIALLY_DEFERRED, deferrable, true, "DEFERRABLE");
  mark(CAS_INITIALLY_DEFERRED, initdeferred, true, "DEFERRABLE");
  mark(CAS_NOT_VALID, notValid, true, "NOT VALID");
  mark(CAS_NO_INHERIT, noInherit, true, "NO INHERIT");
  mark(CAS_NOT_ENFORCED, isEnforced, false, "NOT ENFORCED");

  if (casBits & CAS_NOT_ENFORCED) {
    assign(notValid, true);
  }

  mark(CAS_ENFORCED, isEnforced, true, "ENFORCED");
}

export function parsePartitionStrategy(strategy: string, location: number): number {
  switch (strategy.toLowerCase()) {
    case "list":
      return PARTITION_STRATEGY_LIST;
    case "range":
      return PARTITION_STRATEGY_RANGE;
    case "hash":
      return PARTITION_STRATEGY_HASH;
  }

  ereport(
    ERROR,
    errcode("ERRCODE_INVALID_PARAMETER_VALUE"),
    errmsg('unrecognized partitioning strategy "%s"', strategy),
    parser_errposition(location),
  );

  return PARTITION_STRATEGY_LIST;
}

export function preprocess_pub_all_objtype_list(
  allObjectsList: List,
  pubobjects: Reference,
  allTables: Reference,
  allSequences: Reference,
): void {
  if (allObjectsList === null) {
    return;
  }

  assign(allTables, false);
  assign(allSequences, false);

  for (const obj of allObjectsList) {
    if (obj.pubobjtype === PUBLICATION_ALL_TABLES) {
      if (read(allTables)) {
        syntaxError("invalid publication object list", obj.location);
      }

      assign(allTables, true);
      assign(pubobjects, list_concat(read(pubobjects), obj.except_tables));
    } else if (obj.pubobjtype === PUBLICATION_ALL_SEQUENCES) {
      if (read(allSequences)) {
        syntaxError("invalid publication object list", obj.location);
      }

      assign(allSequences, true);
    }
  }
}

export function preprocess_pubobj_list(pubobjspecList: List): void {
  if (pubobjspecList === null) {
    return;
  }

  let prevobjtype = PUBLICATIONOBJ_CONTINUATION;

  if (linitial(pubobjspecList).pubobjtype === PUBLICATIONOBJ_CONTINUATION) {
    syntaxError("invalid publication object list", linitial(pubobjspecList).location);
  }

  for (const pubobj of pubobjspecList) {
    if (pubobj.pubobjtype === PUBLICATIONOBJ_CONTINUATION) {
      pubobj.pubobjtype = prevobjtype;
    }

    if (pubobj.pubobjtype === PUBLICATIONOBJ_TABLE) {
      if (!pubobj.name && !pubobj.pubtable) {
        syntaxError("invalid table name", pubobj.location);
      }

      if (pubobj.name) {
        const pubtable = makeNode("PublicationTable");
        pubtable.relation = makeRangeVar(null, pubobj.name, pubobj.location);
        pubobj.pubtable = pubtable;
        pubobj.name = null;
      }
    } else if (
      pubobj.pubobjtype === PUBLICATIONOBJ_TABLES_IN_SCHEMA ||
      pubobj.pubobjtype === PUBLICATIONOBJ_TABLES_IN_CUR_SCHEMA
    ) {
      if (pubobj.pubtable && pubobj.pubtable.whereClause) {
        syntaxError("WHERE clause not allowed for schema", pubobj.location);
      }

      if (pubobj.pubtable && pubobj.pubtable.columns) {
        syntaxError("column specification not allowed for schema", pubobj.location);
      }

      if (pubobj.name) {
        pubobj.pubobjtype = PUBLICATIONOBJ_TABLES_IN_SCHEMA;
      } else if (!pubobj.name && !pubobj.pubtable) {
        pubobj.pubobjtype = PUBLICATIONOBJ_TABLES_IN_CUR_SCHEMA;
      } else {
        syntaxError("invalid schema name", pubobj.location);
      }
    }

    prevobjtype = pubobj.pubobjtype;
  }
}

export function makeRecursiveViewSelect(relname: string, aliases: List, query: Value): Node {
  const s = makeNode("SelectStmt");
  const w = makeNode("WithClause");
  const cte = makeNode("CommonTableExpr");
  cte.ctename = relname;
  cte.aliascolnames = aliases;
  cte.ctematerialized = CTEMaterializeDefault;
  cte.ctequery = query;
  cte.location = -1;
  w.recursive = true;
  w.ctes = list_make1(cte);
  w.location = -1;
  s.withClause = w;

  s.targetList = (aliases ?? []).map((alias) => {
    const rt = makeNode("ResTarget");
    rt.val = makeColumnRef(strVal(alias), null, -1);
    rt.location = -1;
    return rt;
  });

  if (s.targetList.length === 0) {
    s.targetList = null;
  }

  s.fromClause = list_make1(makeRangeVar(null, relname, -1));
  return s;
}

function syntaxError(message: string, location: number): never {
  throw new GrammarError(message, location);
}

function assign(reference: Reference | null, value: Value): void {
  if (reference !== null) {
    reference[0][reference[1]] = value;
  }
}

function read(reference: Reference): Value {
  return reference[0][reference[1]];
}

function nameListToString(names: readonly Value[]): string {
  return names.map((name) => (isA(name, "A_Star") ? "*" : strVal(name))).join(".");
}

function isEqualNode(first: Value, second: Value): boolean {
  if (first === second) {
    return true;
  }

  if (
    typeof first !== "object" ||
    typeof second !== "object" ||
    first === null ||
    second === null
  ) {
    return false;
  }

  if (Array.isArray(first) !== Array.isArray(second)) {
    return false;
  }

  const keys = Object.keys(first).filter((key) => key !== "location");

  if (keys.length !== Object.keys(second).filter((key) => key !== "location").length) {
    return false;
  }

  return keys.every((key) => isEqualNode(first[key], second[key]));
}
