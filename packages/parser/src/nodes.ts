/*
 * Follows src/include/nodes/pg_list.h, src/backend/nodes/value.c and makeNode() of PostgreSQL 19.
 *
 * Portions Copyright (c) 1996-2026, PostgreSQL Global Development Group
 * Portions Copyright (c) 1994, Regents of the University of California
 */
import { NODE_MAKERS } from "./generated/nodes";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Value = any;

export interface Node {
  type: string;
  [field: string]: Value;
}

export type List = Value[] | null;

export function makeNode(type: string): Node {
  return NODE_MAKERS[type]();
}

export function palloc_object(): Value {
  return {};
}

export function isA(node: Value, type: string): boolean {
  if (type === "List") {
    return Array.isArray(node);
  }

  return node !== null && node !== undefined && node.type === type;
}

export function makeString(sval: string): Node {
  return { type: "String", sval };
}

export function makeInteger(ival: number | string): Node {
  return { type: "Integer", ival: typeof ival === "string" ? ival.charCodeAt(0) : ival };
}

export function makeFloat(fval: string): Node {
  return { type: "Float", fval };
}

export function makeBoolean(boolval: boolean): Node {
  return { type: "Boolean", boolval };
}

export function strVal(node: Node): string {
  return node.sval;
}

export function intVal(node: Node): number {
  return node.ival;
}

export function boolVal(node: Node): boolean {
  return node.boolval;
}

export function list_make1(first: Value): Value[] {
  return [first];
}

export function list_make2(first: Value, second: Value): Value[] {
  return [first, second];
}

export function list_make3(first: Value, second: Value, third: Value): Value[] {
  return [first, second, third];
}

export function list_make4(first: Value, second: Value, third: Value, fourth: Value): Value[] {
  return [first, second, third, fourth];
}

export function lappend(list: List, item: Value): Value[] {
  if (list === null) {
    return [item];
  }

  list.push(item);
  return list;
}

export function lcons(item: Value, list: List): Value[] {
  if (list === null) {
    return [item];
  }

  list.unshift(item);
  return list;
}

export function list_concat(first: List, second: List): List {
  if (first === null) {
    return second === null ? null : [...second];
  }

  for (const item of second ?? []) first.push(item);

  return first;
}

export function list_length(list: List): number {
  return list === null ? 0 : list.length;
}

export function list_copy_tail(list: List, from: number): List {
  return list === null || list.length <= from ? null : list.slice(from);
}

export function list_truncate(list: List, length: number): List {
  if (length <= 0) {
    return null;
  }

  if (list !== null && list.length > length) {
    list.length = length;
  }

  return list;
}

export function linitial(list: Value[]): Value {
  return list[0];
}

export function lsecond(list: Value[]): Value {
  return list[1];
}

export function lthird(list: Value[]): Value {
  return list[2];
}

export function llast(list: Value[]): Value {
  return list[list.length - 1];
}

export function lfirst(item: Value): Value {
  return item;
}

export function each(list: List): readonly Value[] {
  return list ?? [];
}
