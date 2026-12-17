import { GrammarError, ParseError, TokenError } from "./errors";
import { SourceText } from "./source-text";
import { SYMBOL } from "./generated/symbols";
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

  return error;
}
