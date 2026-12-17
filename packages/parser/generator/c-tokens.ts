export type TokenKind = "identifier" | "number" | "string" | "char" | "punctuator";

export interface Token {
  readonly kind: TokenKind;
  readonly text: string;
}

const PUNCTUATORS = [
  "<<=",
  ">>=",
  "...",
  "->",
  "++",
  "--",
  "<<",
  ">>",
  "<=",
  ">=",
  "==",
  "!=",
  "&&",
  "||",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "&=",
  "|=",
  "^=",
  "##",
];

export function readCTokens(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;

  while (at < source.length) {
    const char = source[at];

    if (/\s/.test(char)) {
      at++;
    } else if (source.startsWith("/*", at)) {
      at = source.indexOf("*/", at + 2) + 2;
    } else if (source.startsWith("//", at)) {
      at = findLineEnd(source, at);
    } else if (char === "#" && isLineStart(source, at)) {
      at = findDirectiveEnd(source, at);
    } else if (/[A-Za-z_]/.test(char)) {
      const [text] = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(at, at + 200))!;
      tokens.push({ kind: "identifier", text });
      at += text.length;
    } else if (/[0-9]/.test(char) || (char === "." && /[0-9]/.test(source[at + 1]))) {
      const [text] = /^(0[xX][0-9A-Fa-f]+|[0-9]*\.?[0-9]+([eE][-+]?[0-9]+)?)[uUlLfF]*/.exec(
        source.slice(at, at + 100),
      )!;

      tokens.push({ kind: "number", text });
      at += text.length;
    } else if (/["']/.test(char)) {
      const end = findQuoteEnd(source, at);
      tokens.push({ kind: char === '"' ? "string" : "char", text: source.slice(at, end) });
      at = end;
    } else {
      const text = PUNCTUATORS.find((candidate) => source.startsWith(candidate, at)) ?? char;
      tokens.push({ kind: "punctuator", text });
      at += text.length;
    }
  }

  return tokens;
}

function findQuoteEnd(source: string, start: number): number {
  const quote = source[start];
  let at = start + 1;
  while (source[at] !== quote) at += source[at] === "\\" ? 2 : 1;
  return at + 1;
}

function findLineEnd(source: string, at: number): number {
  const end = source.indexOf("\n", at);
  return end === -1 ? source.length : end;
}

function findDirectiveEnd(source: string, at: number): number {
  let end = findLineEnd(source, at);
  while (source[end - 1] === "\\") end = findLineEnd(source, end + 1);
  return end;
}

function isLineStart(source: string, at: number): boolean {
  const lineStart = source.lastIndexOf("\n", at - 1) + 1;
  return source.slice(lineStart, at).trim() === "";
}
