/*
 * Follows the error reporting calls of src/backend/utils/error/elog.c and the string helpers
 * PostgreSQL 19's grammar uses.
 *
 * Portions Copyright (c) 1996-2026, PostgreSQL Global Development Group
 * Portions Copyright (c) 1994, Regents of the University of California
 */
import { GrammarError, TokenError } from "./errors";
import type { Node, Value } from "./nodes";

const ERROR = 21;

interface ReportPart {
  readonly code?: string;
  readonly message?: string;
  readonly hint?: string;
  readonly detail?: string;
  readonly location?: number;
}

export function ereport(level: number, ...parts: readonly ReportPart[]): void {
  if (level < ERROR) {
    return;
  }

  const message = parts.find((part) => part.message !== undefined)?.message ?? "";
  const location = parts.find((part) => part.location !== undefined)?.location ?? -1;
  throw new GrammarError(message, location);
}

export function errcode(code: string): ReportPart {
  return { code };
}

export function errmsg(format: string, ...args: readonly Value[]): ReportPart {
  return { message: psprintf(format, ...args) };
}

export function errhint(hint: string): ReportPart {
  return { hint };
}

export function errdetail(detail: string): ReportPart {
  return { detail };
}

export function parser_errposition(location: number): ReportPart {
  return { location };
}

export function parser_yyerror(message: string): never {
  throw new TokenError(message);
}

export function psprintf(format: string, ...args: readonly Value[]): string {
  let next = 0;
  return format.replace(/%[sdu%]/g, (spec) => (spec === "%%" ? "%" : String(args[next++])));
}

export function pstrdup(text: string): string {
  return text;
}

export function strcmp(first: string, second: string): number {
  return first === second ? 0 : first < second ? -1 : 1;
}

export function pg_strcasecmp(first: string, second: string): number {
  return strcmp(first.toLowerCase(), second.toLowerCase());
}

export function defGetInt32(def: Node): number {
  if (def.arg === null || def.arg.type !== "Integer") {
    throw new GrammarError(`${def.defname} requires an integer value`, -1);
  }

  return def.arg.ival;
}
