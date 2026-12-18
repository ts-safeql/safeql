import type { ParseResult } from "@pgsql/types";
import { runParser } from "./driver";
import { GrammarError, ParseError, TokenError } from "./errors";
import type { GrammarContext } from "./grammar";
import { SourceText } from "./source-text";
import { PG_VERSION_NUM } from "./generated/constants";
import { SYMBOL } from "./generated/symbols";
import { toJson } from "./to-json";
import { TokenReader } from "./token-reader";

export { ParseError } from "./errors";

/** A `$n` placeholder: its number and where it starts and ends as string indices. */
export interface Parameter {
  readonly number: number;
  readonly start: number;
  readonly end: number;
}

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

/**
 * Finds the `$n` placeholders PostgreSQL's scanner reads in the text, skipping strings, quoted names
 * and comments. Throws a ParseError when PostgreSQL's scanner rejects the text.
 */
export function findParameters(sql: string): Parameter[] {
  const reader = new TokenReader(new SourceText(sql));
  const parameters: Parameter[] = [];

  try {
    for (let token = reader.next(); token.symbol !== SYMBOL.EOF; token = reader.next()) {
      if (token.symbol === SYMBOL.PARAM) {
        parameters.push({ number: Number(token.value), start: token.start, end: token.end });
      }
    }
  } catch (error) {
    throw toParseError(error, reader);
  }

  return parameters;
}

function toParseError(error: unknown, reader: TokenReader): unknown {
  const { text } = reader;

  if (error instanceof GrammarError) {
    return new ParseError(
      error.message,
      error.location < 0 ? null : text.countCharacters(error.location) + 1,
    );
  }

  if (error instanceof TokenError) {
    const { start, end } = reader.current;
    const near = text.source.slice(start, end);

    const message =
      near === "" ? `${error.message} at end of input` : `${error.message} at or near "${near}"`;

    return new ParseError(message, text.countCharacters(text.getByteOffset(start)) + 1);
  }

  if (error instanceof RangeError && error.message.includes("call stack")) {
    return new ParseError("stack depth limit exceeded", null);
  }

  return error;
}
