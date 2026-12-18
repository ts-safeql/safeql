/*
 * Follows base_yylex and str_udeescape in src/backend/parser/parser.c of PostgreSQL 19.
 *
 * Portions Copyright (c) 1996-2026, PostgreSQL Global Development Group
 * Portions Copyright (c) 1994, Regents of the University of California
 */
import { GrammarError } from "./errors";
import { SYMBOL } from "./generated/symbols";
import { type Token, Scanner, getTruncatedIdentifier } from "./scanner";
import type { SourceText } from "./source-text";

const REPLACEMENTS = new Map<number, ReadonlyMap<number, number>>([
  [SYMBOL.FORMAT, new Map<number, number>([[SYMBOL.JSON, SYMBOL.FORMAT_LA]])],
  [
    SYMBOL.NOT,
    new Map<number, number>([
      [SYMBOL.BETWEEN, SYMBOL.NOT_LA],
      [SYMBOL.IN_P, SYMBOL.NOT_LA],
      [SYMBOL.LIKE, SYMBOL.NOT_LA],
      [SYMBOL.ILIKE, SYMBOL.NOT_LA],
      [SYMBOL.SIMILAR, SYMBOL.NOT_LA],
    ]),
  ],
  [
    SYMBOL.NULLS_P,
    new Map<number, number>([
      [SYMBOL.FIRST_P, SYMBOL.NULLS_LA],
      [SYMBOL.LAST_P, SYMBOL.NULLS_LA],
    ]),
  ],
  [
    SYMBOL.WITH,
    new Map<number, number>([
      [SYMBOL.TIME, SYMBOL.WITH_LA],
      [SYMBOL.ORDINALITY, SYMBOL.WITH_LA],
    ]),
  ],
  [SYMBOL.WITHOUT, new Map<number, number>([[SYMBOL.TIME, SYMBOL.WITHOUT_LA]])],
]);

export class TokenReader {
  private readonly scanner: Scanner;
  readonly text: SourceText;
  private lookahead: Token | null = null;
  current: Token = { symbol: SYMBOL.EOF, value: null, start: 0, end: 0 };

  constructor(text: SourceText) {
    this.text = text;
    this.scanner = new Scanner(text);
  }

  next(): Token {
    const token = this.lookahead ?? this.scanner.next();
    this.lookahead = null;
    this.current = token;

    const replacements = REPLACEMENTS.get(token.symbol);

    if (replacements !== undefined) {
      this.lookahead = this.scanner.next();
      const replaced = replacements.get(this.lookahead.symbol);

      if (replaced !== undefined) {
        this.current = { ...token, symbol: replaced };
      }

      return this.current;
    }

    switch (token.symbol) {
      case SYMBOL.UIDENT:
      case SYMBOL.USCONST:
        this.current = this.readUnicode(token);
    }

    return this.current;
  }

  private readUnicode(token: Token): Token {
    const next = this.scanner.next();
    let escape = "\\";
    let end = token.end;

    if (next.symbol === SYMBOL.UESCAPE) {
      const third = this.scanner.next();

      if (third.symbol !== SYMBOL.SCONST) {
        throw this.scanner.buildError("UESCAPE must be followed by a simple string literal", third);
      }

      const value = String(third.value);

      if (getByteLength(value) !== 1 || !isValidEscape(value)) {
        throw this.scanner.buildError("invalid Unicode escape character", third);
      }

      escape = value;
      end = third.end;
    } else {
      this.lookahead = next;
    }

    const decoded = this.decodeEscapes(token, escape);

    if (token.symbol === SYMBOL.UIDENT) {
      return { ...token, symbol: SYMBOL.IDENT, value: getTruncatedIdentifier(decoded), end };
    }

    return { ...token, symbol: SYMBOL.SCONST, value: decoded, end };
  }

  private decodeEscapes(token: Token, escape: string): string {
    const value = String(token.value);
    let out = "";
    let firstSurrogate = 0;
    let at = 0;

    const getPosition = (): number => {
      return this.text.getByteOffset(token.start) + getByteLength(value.slice(0, at)) + 3;
    };

    const buildPairError = (): GrammarError => {
      return new GrammarError("invalid Unicode surrogate pair", getPosition());
    };

    while (at < value.length) {
      if (value[at] !== escape) {
        if (firstSurrogate !== 0) {
          throw buildPairError();
        }

        out += value[at++];
        continue;
      }

      if (value[at + 1] === escape) {
        if (firstSurrogate !== 0) {
          throw buildPairError();
        }

        out += escape;
        at += 2;
        continue;
      }

      const short = /^[0-9A-Fa-f]{4}/.exec(value.slice(at + 1, at + 5));

      const long =
        value[at + 1] === "+" ? /^[0-9A-Fa-f]{6}/.exec(value.slice(at + 2, at + 8)) : null;

      if (short === null && long === null) {
        throw new GrammarError("invalid Unicode escape", getPosition());
      }

      const [digits] = (short ?? long)!;
      const code = parseInt(digits, 16);

      if (code <= 0 || code > 0x10ffff) {
        throw new GrammarError("invalid Unicode escape value", getPosition());
      }

      if (firstSurrogate !== 0) {
        if (code < 0xdc00 || code > 0xdfff) {
          throw buildPairError();
        }

        out += String.fromCodePoint(0x10000 + ((firstSurrogate - 0xd800) << 10) + (code - 0xdc00));
        firstSurrogate = 0;
      } else if (code >= 0xd800 && code <= 0xdbff) {
        firstSurrogate = code;
      } else {
        if (code >= 0xdc00 && code <= 0xdfff) {
          throw buildPairError();
        }

        out += String.fromCodePoint(code);
      }

      at += short !== null ? 5 : 8;
    }

    if (firstSurrogate !== 0) {
      throw buildPairError();
    }

    return out;
  }
}

function isValidEscape(char: string): boolean {
  return !/[0-9A-Fa-f+'" \t\n\r\v\f]/.test(char);
}

function getByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}
