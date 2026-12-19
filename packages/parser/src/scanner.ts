/*
 * Follows src/backend/parser/scan.l and src/backend/parser/scansup.c of PostgreSQL 19.
 *
 * Portions Copyright (c) 1996-2026, PostgreSQL Global Development Group
 * Portions Copyright (c) 1994, Regents of the University of California
 */
import { GrammarError } from "./errors";
import { CHAR_SYMBOLS, KEYWORDS, SYMBOL } from "./generated/symbols";
import { SourceText } from "./source-text";

export const NAMEDATALEN = 64;

export interface Span {
  readonly start: number;
  readonly end: number;
}

export interface Token {
  readonly symbol: number;
  readonly value: string | number | null;
  readonly start: number;
  readonly end: number;
}

const SPACE = /[ \t\n\r\f\v]/;
const IDENTIFIER = /[A-Za-z\u0080-￿_][A-Za-z\u0080-￿_0-9$]*/y;
const OPERATOR = /[~!@#^&|`?+\-*/%<>=]+/y;
const PARAM = /\$[0-9]+/y;
const PARAM_JUNK = /\$[0-9]+[A-Za-z\u0080-￿_][A-Za-z\u0080-￿_0-9$]*/y;
const DOLLAR_DELIMITER = /\$([A-Za-z\u0080-￿_][A-Za-z\u0080-￿_0-9]*)?\$/y;
const DOLLAR_FAILED = /\$[A-Za-z\u0080-￿_][A-Za-z\u0080-￿_0-9]*/y;
const QUOTE_CONTINUE = /[ \t\f\v]*(?:--[^\n\r]*)?[\n\r](?:[ \t\n\r\f\v]|--[^\n\r]*[\n\r])*'/y;
const SELF_CHARS = ",()[].;:+-*/%^<>=";

const DEC = "[0-9](?:_?[0-9])*";
const NUMERIC = `(?:${DEC}\\.(?:${DEC})?|\\.${DEC})`;
const REAL = `(?:${DEC}|${NUMERIC})[Ee][-+]?${DEC}`;
const IDENT = "[A-Za-z\\u0080-\\uffff_][A-Za-z\\u0080-\\uffff_0-9$]*";

type NumberRule =
  | "decimal"
  | "hex"
  | "octal"
  | "binary"
  | "hexfail"
  | "octfail"
  | "binfail"
  | "numeric"
  | "numericfail"
  | "real"
  | "junk";

const NUMBER_RULES: ReadonlyArray<readonly [NumberRule, RegExp]> = [
  ["decimal", new RegExp(DEC, "y")],
  ["hex", /0[xX](?:_?[0-9A-Fa-f])+/y],
  ["octal", /0[oO](?:_?[0-7])+/y],
  ["binary", /0[bB](?:_?[01])+/y],
  ["hexfail", /0[xX]_?/y],
  ["octfail", /0[oO]_?/y],
  ["binfail", /0[bB]_?/y],
  ["numeric", new RegExp(NUMERIC, "y")],
  ["numericfail", new RegExp(`${DEC}\\.\\.`, "y")],
  ["real", new RegExp(REAL, "y")],
  ["junk", new RegExp(`(?:${DEC}|${NUMERIC})[Ee][-+]`, "y")],
  ["junk", new RegExp(`${DEC}${IDENT}`, "y")],
  ["junk", new RegExp(`${NUMERIC}${IDENT}`, "y")],
  ["junk", new RegExp(`${REAL}${IDENT}`, "y")],
];

const NUMBER_FAILURES = new Map<NumberRule, string>([
  ["hexfail", "invalid hexadecimal integer"],
  ["octfail", "invalid octal integer"],
  ["binfail", "invalid binary integer"],
  ["junk", "trailing junk after numeric literal"],
]);

type StringKind = "bit" | "hex" | "plain" | "escaped" | "unicode";

interface StringRule {
  readonly prefix: number;
  readonly initial: string;
  readonly symbol: number;
  readonly unterminated: string;
  readonly doublesQuote: boolean;
}

export class Scanner {
  private readonly text: SourceText;
  private readonly source: string;
  private at = 0;

  constructor(text: SourceText) {
    this.text = text;
    this.source = text.source;
  }

  next(): Token {
    this.readWhitespace();
    const start = this.at;
    const source = this.source;

    if (start >= source.length) {
      return { symbol: SYMBOL.EOF, value: null, start, end: start };
    }

    const char = source[start];
    const following = source[start + 1];

    switch (char) {
      case "b":
      case "B":
        if (following === "'") {
          return this.readString("bit", start);
        }

        break;
      case "x":
      case "X":
        if (following === "'") {
          return this.readString("hex", start);
        }

        break;
      case "n":
      case "N":
        if (following === "'") {
          return this.readNationalPrefix(start);
        }

        break;
      case "e":
      case "E":
        if (following === "'") {
          return this.readString("escaped", start);
        }

        break;
      case "u":
      case "U":
        if (following === "&") {
          return this.readUnicodePrefix(start);
        }

        break;
      case "'":
        return this.readString("plain", start);
      case '"':
        return this.readQuotedIdentifier(start);
      case "$":
        return this.readDollar(start);
    }

    if (isDigit(char) || (char === "." && isDigit(following))) {
      return this.readNumber(start);
    }

    if (isIdentifierStart(char)) {
      return this.readIdentifier(start);
    }

    if (char === ":" && following === ":") {
      return this.readFixed(SYMBOL.TYPECAST, 2);
    }

    if (char === ":" && following === "=") {
      return this.readFixed(SYMBOL.COLON_EQUALS, 2);
    }

    if (char === "." && following === ".") {
      return this.readFixed(SYMBOL.DOT_DOT, 2);
    }

    OPERATOR.lastIndex = start;

    if (OPERATOR.test(source)) {
      return this.readOperator(start, OPERATOR.lastIndex);
    }

    return this.readFixed(getCharSymbol(char), 1);
  }

  buildError(message: string, { start, end }: Span): GrammarError {
    const near = this.source.slice(start, end);
    const text = near === "" ? `${message} at end of input` : `${message} at or near "${near}"`;
    return new GrammarError(text, this.text.getByteOffset(start));
  }

  private readFixed(symbol: number, length: number): Token {
    const start = this.at;
    this.at = start + length;
    return { symbol, value: null, start, end: this.at };
  }

  private readUnicodePrefix(start: number): Token {
    switch (this.source[start + 2]) {
      case "'":
        return this.readString("unicode", start);
      case '"':
        return this.readQuotedIdentifier(start);
      default:
        this.at = start + 1;

        return {
          symbol: SYMBOL.IDENT,
          value: this.source[start].toLowerCase(),
          start,
          end: start + 1,
        };
    }
  }

  private readWhitespace(): void {
    const source = this.source;

    while (this.at < source.length) {
      const char = source[this.at];

      if (SPACE.test(char)) {
        this.at++;
      } else if (char === "-" && source[this.at + 1] === "-") {
        while (this.at < source.length && source[this.at] !== "\n" && source[this.at] !== "\r")
          this.at++;
      } else if (char === "/" && source[this.at + 1] === "*") {
        this.readBlockComment();
      } else {
        return;
      }
    }
  }

  private readBlockComment(): void {
    const source = this.source;
    const start = this.at;
    let depth = 0;
    this.at += 2;

    while (this.at < source.length) {
      if (source[this.at] === "/" && source[this.at + 1] === "*") {
        depth++;
        this.at += 2;
      } else if (source[this.at] === "*") {
        while (source[this.at] === "*") this.at++;

        if (source[this.at] === "/") {
          this.at++;

          if (depth <= 0) {
            return;
          }

          depth--;
        }
      } else {
        this.at++;
      }
    }

    throw this.buildError("unterminated /* comment", { start, end: source.length });
  }

  private readNationalPrefix(start: number): Token {
    this.at = start + 1;
    const symbol = KEYWORDS.get("nchar");

    if (symbol !== undefined) {
      return { symbol, value: "nchar", start, end: start + 1 };
    }

    return { symbol: SYMBOL.IDENT, value: "n", start, end: start + 1 };
  }

  private readIdentifier(start: number): Token {
    IDENTIFIER.lastIndex = start;
    IDENTIFIER.test(this.source);
    const end = IDENTIFIER.lastIndex;
    this.at = end;
    const text = this.source.slice(start, end);
    const lower = toAsciiLower(text);
    const keyword = KEYWORDS.get(lower);

    if (keyword !== undefined) {
      return { symbol: keyword, value: lower, start, end };
    }

    return { symbol: SYMBOL.IDENT, value: getTruncatedIdentifier(lower), start, end };
  }

  private readOperator(start: number, end: number): Token {
    const source = this.source;
    const text = source.slice(start, end);

    if (text.startsWith("/*")) {
      this.readBlockComment();
      return this.next();
    }

    if (text.length === 1 && SELF_CHARS.includes(text)) {
      return this.readFixed(getCharSymbol(text), 1);
    }

    if (text.length === 2) {
      const symbol = TWO_CHAR_OPERATORS[text];

      if (symbol !== undefined) {
        return this.readFixed(symbol, 2);
      }
    }

    let length = text.length;
    const comment = [text.indexOf("/*"), text.indexOf("--")].filter((index) => index >= 0);

    if (comment.length > 0) {
      length = Math.min(...comment);
    }

    if (length > 1 && (text[length - 1] === "+" || text[length - 1] === "-")) {
      const hasSpecial = /[~!@#^&|`?%]/.test(text.slice(0, length - 1));

      if (!hasSpecial) {
        do length--;
        while (length > 1 && (text[length - 1] === "+" || text[length - 1] === "-"));
      }
    }

    const kept = text.slice(0, length);

    if (length < text.length) {
      if (length === 1 && SELF_CHARS.includes(kept)) {
        return this.readFixed(getCharSymbol(kept), 1);
      }

      if (length === 2) {
        const symbol = TWO_CHAR_OPERATORS[kept];

        if (symbol !== undefined) {
          return this.readFixed(symbol, 2);
        }
      }
    }

    this.at = start + length;

    if (length >= NAMEDATALEN) {
      throw this.buildError("operator too long", { start, end: start + length });
    }

    return { symbol: SYMBOL.Op, value: kept, start, end: start + length };
  }

  private readNumber(start: number): Token {
    let best: NumberRule | undefined;
    let bestEnd = start;

    for (const [rule, pattern] of NUMBER_RULES) {
      pattern.lastIndex = start;

      if (pattern.test(this.source) && pattern.lastIndex > bestEnd) {
        best = rule;
        bestEnd = pattern.lastIndex;
      }
    }

    if (best === undefined) {
      return this.readFixed(getCharSymbol("."), 1);
    }

    const failure = NUMBER_FAILURES.get(best);

    if (failure !== undefined) {
      throw this.buildError(failure, { start, end: bestEnd });
    }

    if (best === "numericfail") {
      bestEnd -= 2;
    }

    this.at = bestEnd;
    const text = this.source.slice(start, bestEnd);

    switch (best) {
      case "numeric":
      case "real":
        return { symbol: SYMBOL.FCONST, value: text, start, end: bestEnd };
      default: {
        const value = parseInteger(text);

        if (value === null) {
          return { symbol: SYMBOL.FCONST, value: text, start, end: bestEnd };
        }

        return { symbol: SYMBOL.ICONST, value, start, end: bestEnd };
      }
    }
  }

  private readDollar(start: number): Token {
    const source = this.source;
    PARAM_JUNK.lastIndex = start;

    if (PARAM_JUNK.test(source)) {
      throw this.buildError("trailing junk after parameter", { start, end: PARAM_JUNK.lastIndex });
    }

    PARAM.lastIndex = start;

    if (PARAM.test(source)) {
      const end = PARAM.lastIndex;
      this.at = end;
      const value = parseInteger(source.slice(start + 1, end));

      if (value === null) {
        throw this.buildError("parameter number too large", { start, end });
      }

      return { symbol: SYMBOL.PARAM, value, start, end };
    }

    DOLLAR_DELIMITER.lastIndex = start;

    if (DOLLAR_DELIMITER.test(source)) {
      return this.readDollarQuoted(start, DOLLAR_DELIMITER.lastIndex);
    }

    return this.readFixed(getCharSymbol("$"), 1);
  }

  private readDollarQuoted(start: number, bodyStart: number): Token {
    const source = this.source;
    const delimiter = source.slice(start, bodyStart);
    let at = bodyStart;
    let literal = "";

    while (at < source.length) {
      const dollar = source.indexOf("$", at);

      if (dollar === -1) {
        break;
      }

      literal += source.slice(at, dollar);
      DOLLAR_DELIMITER.lastIndex = dollar;

      if (DOLLAR_DELIMITER.test(source)) {
        const end = DOLLAR_DELIMITER.lastIndex;

        if (source.slice(dollar, end) === delimiter) {
          this.at = end;
          return { symbol: SYMBOL.SCONST, value: literal, start, end };
        }

        literal += source.slice(dollar, end - 1);
        at = end - 1;
        continue;
      }

      DOLLAR_FAILED.lastIndex = dollar;

      if (DOLLAR_FAILED.test(source)) {
        literal += source.slice(dollar, DOLLAR_FAILED.lastIndex);
        at = DOLLAR_FAILED.lastIndex;
        continue;
      }

      literal += "$";
      at = dollar + 1;
    }

    throw this.buildError("unterminated dollar-quoted string", { start, end: source.length });
  }

  private readQuotedIdentifier(start: number): Token {
    const source = this.source;
    const unicode = source[start] !== '"';
    let at = start + (unicode ? 3 : 1);
    let literal = "";

    for (;;) {
      const quote = source.indexOf('"', at);

      if (quote === -1) {
        throw this.buildError("unterminated quoted identifier", { start, end: source.length });
      }

      literal += source.slice(at, quote);

      if (source[quote + 1] === '"') {
        literal += '"';
        at = quote + 2;
        continue;
      }

      at = quote + 1;
      break;
    }

    this.at = at;

    if (literal === "") {
      throw this.buildError("zero-length delimited identifier", { start, end: at });
    }

    if (unicode) {
      return { symbol: SYMBOL.UIDENT, value: literal, start, end: at };
    }

    return { symbol: SYMBOL.IDENT, value: getTruncatedIdentifier(literal), start, end: at };
  }

  private readString(kind: StringKind, start: number): Token {
    const rule = STRING_RULES[kind];
    const escaped = kind === "escaped";
    const literal = new LiteralBuffer(escaped);

    if (rule.initial !== "") {
      literal.add(rule.initial);
    }

    let at = start + rule.prefix;

    for (;;) {
      at = escaped ? this.readEscapedPart(literal, at) : this.readPlainPart(literal, at);

      if (at >= this.source.length) {
        throw this.buildError(rule.unterminated, { start, end: this.source.length });
      }

      if (rule.doublesQuote && this.source[at + 1] === "'") {
        literal.add("'");
        at += 2;
        continue;
      }

      at++;
      QUOTE_CONTINUE.lastIndex = at;

      if (!QUOTE_CONTINUE.test(this.source)) {
        break;
      }

      at = QUOTE_CONTINUE.lastIndex;
    }

    this.at = at;
    return { symbol: rule.symbol, value: literal.toString(), start, end: at };
  }

  private readPlainPart(literal: LiteralBuffer, from: number): number {
    const quote = this.source.indexOf("'", from);
    const end = quote === -1 ? this.source.length : quote;
    literal.add(this.source.slice(from, end));
    return end;
  }

  private readEscapedPart(literal: LiteralBuffer, from: number): number {
    const source = this.source;
    let at = from;
    let firstSurrogate = 0;
    let surrogateStart = 0;

    while (at < source.length) {
      const char = source[at];

      if (firstSurrogate !== 0 && (char !== "\\" || !/^[uU]/.test(source[at + 1] ?? ""))) {
        throw this.buildError("invalid Unicode surrogate pair", {
          start: at,
          end: Math.min(at + 1, source.length),
        });
      }

      if (char === "'") {
        return at;
      }

      if (char !== "\\") {
        const next = findSpecial(source, at);
        literal.add(source.slice(at, next));
        at = next;
        continue;
      }

      const escape = source[at + 1];
      const unicode = /^\\(u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8})/.exec(source.slice(at, at + 10));

      if (unicode !== null) {
        const [matched, digits] = unicode;
        const end = at + matched.length;
        const code = parseInt(digits.slice(1), 16);

        if (firstSurrogate !== 0) {
          if (!isSecondSurrogate(code)) {
            throw this.buildError("invalid Unicode surrogate pair", { start: at, end });
          }

          const pair = 0x10000 + ((firstSurrogate - 0xd800) << 10) + (code - 0xdc00);
          literal.add(this.getCharacter(pair, { start: surrogateStart, end }));

          firstSurrogate = 0;
        } else if (isFirstSurrogate(code)) {
          firstSurrogate = code;
          surrogateStart = at;
        } else {
          if (isSecondSurrogate(code)) {
            throw this.buildError("invalid Unicode surrogate pair", { start: at, end });
          }

          literal.add(this.getCharacter(code, { start: at, end }));
        }

        at = end;
        continue;
      }

      if (escape === undefined) {
        literal.add("\\");
        at++;
        continue;
      }

      if (/[uU]/.test(escape)) {
        throw new GrammarError("invalid Unicode escape", this.text.getByteOffset(at));
      }

      const octal = /^\\([0-7]{1,3})/.exec(source.slice(at, at + 4));

      if (octal !== null) {
        const [matched, digits] = octal;
        literal.addByte(parseInt(digits, 8) & 0xff);
        at += matched.length;
        continue;
      }

      const hex = /^\\x([0-9A-Fa-f]{1,2})/.exec(source.slice(at, at + 4));

      if (hex !== null) {
        const [matched, digits] = hex;
        literal.addByte(parseInt(digits, 16));
        at += matched.length;
        continue;
      }

      const character = String.fromCodePoint(source.codePointAt(at + 1)!);
      literal.add(SINGLE_ESCAPES[character] ?? character);
      at += 1 + character.length;
    }

    if (firstSurrogate !== 0) {
      throw this.buildError("invalid Unicode surrogate pair", {
        start: source.length,
        end: source.length,
      });
    }

    return at;
  }

  private getCharacter(code: number, span: Span): string {
    if (code <= 0 || code > 0x10ffff) {
      throw this.buildError("invalid Unicode escape value", span);
    }

    return String.fromCodePoint(code);
  }
}

const STRING_RULES = {
  bit: {
    prefix: 2,
    initial: "b",
    symbol: SYMBOL.BCONST,
    unterminated: "unterminated bit string literal",
    doublesQuote: false,
  },
  hex: {
    prefix: 2,
    initial: "x",
    symbol: SYMBOL.XCONST,
    unterminated: "unterminated hexadecimal string literal",
    doublesQuote: false,
  },
  plain: {
    prefix: 1,
    initial: "",
    symbol: SYMBOL.SCONST,
    unterminated: "unterminated quoted string",
    doublesQuote: true,
  },
  escaped: {
    prefix: 2,
    initial: "",
    symbol: SYMBOL.SCONST,
    unterminated: "unterminated quoted string",
    doublesQuote: true,
  },
  unicode: {
    prefix: 3,
    initial: "",
    symbol: SYMBOL.USCONST,
    unterminated: "unterminated quoted string",
    doublesQuote: true,
  },
} satisfies Record<StringKind, StringRule>;

const TWO_CHAR_OPERATORS: Record<string, number | undefined> = {
  "=>": SYMBOL.EQUALS_GREATER,
  ">=": SYMBOL.GREATER_EQUALS,
  "<=": SYMBOL.LESS_EQUALS,
  "<>": SYMBOL.NOT_EQUALS,
  "!=": SYMBOL.NOT_EQUALS,
};

const SINGLE_ESCAPES: Record<string, string> = {
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
};

class LiteralBuffer {
  private readonly bytes: number[] | null;
  private text = "";
  private highBytes = false;

  constructor(escaped: boolean) {
    this.bytes = escaped ? [] : null;
  }

  add(text: string): void {
    if (this.bytes === null) {
      this.text += text;
      return;
    }

    for (const byte of ENCODER.encode(text)) this.bytes.push(byte);
  }

  addByte(byte: number): void {
    if (byte === 0 || byte >= 0x80) {
      this.highBytes = true;
    }

    this.bytes!.push(byte);
  }

  toString(): string {
    if (this.bytes === null) {
      return this.text;
    }

    const bytes = Uint8Array.from(this.bytes);

    if (this.highBytes) {
      checkUtf8(bytes);
    }

    return DECODER.decode(bytes);
  }
}

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder("utf-8", { ignoreBOM: true });

function checkUtf8(bytes: Uint8Array): void {
  let at = 0;

  while (at < bytes.length) {
    const length = getValidLength(bytes, at);

    if (length === 0) {
      const expected = Math.min(getExpectedLength(bytes[at]), bytes.length - at);

      const shown = [...bytes.subarray(at, at + expected)].map(
        (byte) => `0x${byte.toString(16).padStart(2, "0")}`,
      );

      throw new GrammarError(`invalid byte sequence for encoding "UTF8": ${shown.join(" ")}`, -1);
    }

    at += length;
  }
}

function getExpectedLength(first: number): number {
  if ((first & 0x80) === 0) {
    return 1;
  }

  if ((first & 0xe0) === 0xc0) {
    return 2;
  }

  if ((first & 0xf0) === 0xe0) {
    return 3;
  }

  if ((first & 0xf8) === 0xf0) {
    return 4;
  }

  return 1;
}

function getValidLength(bytes: Uint8Array, at: number): number {
  const first = bytes[at];

  if (first === 0) {
    return 0;
  }

  if (first < 0x80) {
    return 1;
  }

  const length = getExpectedLength(first);

  if (length === 1 || at + length > bytes.length) {
    return 0;
  }

  const second = bytes[at + 1];

  for (let index = 1; index < length; index++) {
    if ((bytes[at + index] & 0xc0) !== 0x80) {
      return 0;
    }
  }

  if (length === 2 && first < 0xc2) {
    return 0;
  }

  if (length === 3 && first === 0xe0 && second < 0xa0) {
    return 0;
  }

  if (length === 3 && first === 0xed && second > 0x9f) {
    return 0;
  }

  if (length === 4 && first === 0xf0 && second < 0x90) {
    return 0;
  }

  if (length === 4 && (first > 0xf4 || (first === 0xf4 && second > 0x8f))) {
    return 0;
  }

  return length;
}

function findSpecial(source: string, from: number): number {
  let at = from;
  while (at < source.length && source[at] !== "\\" && source[at] !== "'") at++;
  return at;
}

function getCharSymbol(char: string): number {
  return CHAR_SYMBOLS[char.charCodeAt(0)] ?? SYMBOL.UNDEF;
}

function isFirstSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isSecondSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function isDigit(char: string | undefined): boolean {
  return char !== undefined && char >= "0" && char <= "9";
}

function isIdentifierStart(char: string): boolean {
  return (
    (char >= "a" && char <= "z") ||
    (char >= "A" && char <= "Z") ||
    char === "_" ||
    char.charCodeAt(0) >= 0x80
  );
}

function toAsciiLower(text: string): string {
  return /[\u0080-\uffff]/.test(text)
    ? text.replace(/[A-Z]+/g, (upper) => upper.toLowerCase())
    : text.toLowerCase();
}

export function getTruncatedIdentifier(identifier: string): string {
  if (identifier.length < NAMEDATALEN / 4) {
    return identifier;
  }

  const bytes = ENCODER.encode(identifier);

  if (bytes.length < NAMEDATALEN) {
    return identifier;
  }

  let end = NAMEDATALEN - 1;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return DECODER.decode(bytes.subarray(0, end));
}

function parseInteger(text: string): number | null {
  const digits = text.replace(/_/g, "");

  const base = /^0[xX]/.test(digits)
    ? 16
    : /^0[oO]/.test(digits)
      ? 8
      : /^0[bB]/.test(digits)
        ? 2
        : 10;

  const body = base === 10 ? digits : digits.slice(2);
  let value = 0;

  for (const char of body) {
    value = value * base + parseInt(char, base);

    if (value > 2147483647) {
      return null;
    }
  }

  return value;
}
