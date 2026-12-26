import { GrammarError, ParseError, TokenError } from "./errors";
import { SYMBOL } from "./generated/symbols";
import type { Token } from "./scanner";
import { SourceText } from "./source-text";
import { TokenReader } from "./token-reader";

export { ParseError } from "./errors";

/** A `$n` placeholder: its number and where it starts and ends as string indices. */
export interface Parameter {
  readonly number: number;
  readonly start: number;
  readonly end: number;
}

/**
 * Finds the `$n` placeholders PostgreSQL's scanner reads in the text, skipping strings, quoted names
 * and comments. Throws a ParseError when PostgreSQL's scanner rejects the text.
 */
export function findParameters(sql: string): Parameter[] {
  return readTokens(sql)
    .filter(({ symbol }) => symbol === SYMBOL.PARAM)
    .map(({ value, start, end }) => ({ number: Number(value), start, end }));
}

/**
 * Counts the statements in the text, split at each `;` PostgreSQL's scanner reads and without the empty
 * ones. Throws a ParseError when PostgreSQL's scanner rejects the text.
 */
export function countStatements(sql: string): number {
  const isSeparator = ({ start, end }: Token) => sql.slice(start, end) === ";";

  return readTokens(sql).filter((token, index, tokens) => {
    const isFirst = index === 0 || isSeparator(tokens[index - 1]);
    return isFirst && !isSeparator(token);
  }).length;
}

function readTokens(sql: string): Token[] {
  const reader = new TokenReader(new SourceText(sql));
  const tokens: Token[] = [];

  try {
    for (let token = reader.next(); token.symbol !== SYMBOL.EOF; token = reader.next()) {
      tokens.push(token);
    }
  } catch (error) {
    throw toParseError(error, reader);
  }

  return tokens;
}

export function toParseError(error: unknown, reader: TokenReader): unknown {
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
