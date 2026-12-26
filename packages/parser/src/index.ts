import type { ParseResult } from "@pgsql/types";
import { runParser } from "./driver";
import { ParseError } from "./errors";
import type { GrammarContext } from "./grammar";
import { SourceText } from "./source-text";
import { PG_VERSION_NUM } from "./generated/constants";
import { toJson } from "./to-json";
import { TokenReader } from "./token-reader";
import { toParseError } from "./tokens";

export { ParseError } from "./errors";
export { findParameters, type Parameter } from "./tokens";

/**
 * Parses SQL the way PostgreSQL 19 does and returns its raw syntax trees in libpg_query's JSON shape.
 * Throws a ParseError, with PostgreSQL's message and 1-based position, when PostgreSQL rejects the text.
 */
export function parse(sql: string): ParseResult {
  if (sql === "") {
    throw new ParseError("Query cannot be empty", null);
  }

  const reader = new TokenReader(new SourceText(sql));
  const context: GrammarContext = { parsetree: null };

  try {
    runParser(reader, context);
    return { version: PG_VERSION_NUM, stmts: (context.parsetree ?? []).map(toJson) };
  } catch (error) {
    throw toParseError(error, reader);
  }
}
