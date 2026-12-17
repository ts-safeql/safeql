/*
 * Follows src/backend/nodes/makefuncs.c of PostgreSQL 19.
 *
 * Portions Copyright (c) 1996-2026, PostgreSQL Global Development Group
 * Portions Copyright (c) 1994, Regents of the University of California
 */
import { type List, type Node, type Value, list_make1, makeNode, makeString } from "./nodes";

export function makeA_Expr(
  kind: number,
  name: List,
  lexpr: Value,
  rexpr: Value,
  location: number,
): Node {
  const a = makeNode("A_Expr");
  a.kind = kind;
  a.name = name;
  a.lexpr = lexpr;
  a.rexpr = rexpr;
  a.location = location;
  return a;
}

const RELPERSISTENCE_PERMANENT = "p";
const DEFELEM_UNSPEC = 0;

export function makeSimpleA_Expr(
  kind: number,
  name: string,
  lexpr: Value,
  rexpr: Value,
  location: number,
): Node {
  return makeA_Expr(kind, list_make1(makeString(name)), lexpr, rexpr, location);
}

export function makeTypeName(typnam: string): Node {
  return makeTypeNameFromNameList(list_make1(makeString(typnam)));
}

export function makeTypeNameFromNameList(names: List): Node {
  const n = makeNode("TypeName");
  n.names = names;
  n.typmods = null;
  n.typemod = -1;
  n.location = -1;
  return n;
}

export function makeRangeVar(
  schemaname: string | null,
  relname: string | null,
  location: number,
): Node {
  const r = makeNode("RangeVar");
  r.schemaname = schemaname;
  r.relname = relname;
  r.inh = true;
  r.relpersistence = RELPERSISTENCE_PERMANENT;
  r.location = location;
  return r;
}

export function makeDefElem(name: string, arg: Value, location: number): Node {
  return makeDefElemExtended(null, name, arg, DEFELEM_UNSPEC, location);
}

export function makeDefElemExtended(
  nameSpace: string | null,
  name: string,
  arg: Value,
  defaction: number,
  location: number,
): Node {
  const res = makeNode("DefElem");
  res.defnamespace = nameSpace;
  res.defname = name;
  res.arg = arg;
  res.defaction = defaction;
  res.location = location;
  return res;
}

export function makeFuncCall(name: List, args: List, funcformat: number, location: number): Node {
  const n = makeNode("FuncCall");
  n.funcname = name;
  n.args = args;
  n.funcformat = funcformat;
  n.location = location;
  return n;
}

export function makeAlias(aliasname: string, colnames: List): Node {
  const a = makeNode("Alias");
  a.aliasname = aliasname;
  a.colnames = colnames;
  return a;
}

export function makeBoolExpr(boolop: number, args: List, location: number): Node {
  const b = makeNode("BoolExpr");
  b.boolop = boolop;
  b.args = args;
  b.location = location;
  return b;
}

export function makeGroupingSet(kind: number, content: List, location: number): Node {
  const n = makeNode("GroupingSet");
  n.kind = kind;
  n.content = content;
  n.location = location;
  return n;
}

export function makeJsonFormat(type: number, encoding: number, location: number): Node {
  const jf = makeNode("JsonFormat");
  jf.format_type = type;
  jf.encoding = encoding;
  jf.location = location;
  return jf;
}

export function makeJsonValueExpr(rawExpr: Value, formattedExpr: Value, format: Value): Node {
  const jve = makeNode("JsonValueExpr");
  jve.raw_expr = rawExpr;
  jve.formatted_expr = formattedExpr;
  jve.format = format;
  return jve;
}

export function makeJsonKeyValue(key: Value, value: Value): Node {
  const n = makeNode("JsonKeyValue");
  n.key = key;
  n.value = value;
  return n;
}

export function makeJsonIsPredicate(
  expr: Value,
  format: Value,
  itemType: number,
  uniqueKeys: boolean,
  exprBaseType: number,
  location: number,
): Node {
  const n = makeNode("JsonIsPredicate");
  n.expr = expr;
  n.format = format;
  n.item_type = itemType;
  n.unique_keys = uniqueKeys;
  n.exprBaseType = exprBaseType;
  n.location = location;
  return n;
}

export function makeJsonBehavior(btype: number, expr: Value, location: number): Node {
  const behavior = makeNode("JsonBehavior");
  behavior.btype = btype;
  behavior.expr = expr;
  behavior.location = location;
  return behavior;
}

export function makeJsonTablePathSpec(
  string: string,
  name: string | null,
  stringLocation: number,
  nameLocation: number,
): Node {
  const pathspec = makeNode("JsonTablePathSpec");
  pathspec.string = makeStringConst(string, stringLocation);

  if (name !== null) {
    pathspec.name = name;
  }

  pathspec.name_location = nameLocation;
  pathspec.location = stringLocation;
  return pathspec;
}

export function makeVacuumRelation(relation: Value, oid: number, vaCols: List): Node {
  const v = makeNode("VacuumRelation");
  v.relation = relation;
  v.oid = oid;
  v.va_cols = vaCols;
  return v;
}

export function makeStringConst(str: string, location: number): Node {
  return makeConst({ type: "String", sval: str }, location);
}

export function makeConst(value: Node, location: number): Node {
  const n = makeNode("A_Const");
  n.val = { node: value, ival: value, fval: value, boolval: value, sval: value, bsval: value };
  n.location = location;
  return n;
}
