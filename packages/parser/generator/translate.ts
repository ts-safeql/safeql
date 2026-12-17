import { type Token, readCTokens } from "./c-tokens.ts";
import { findClose, getNestingChange, parseCLiteral } from "./headers.ts";

export interface TranslateContext {
  readonly constants: ReadonlyMap<string, number | string>;
  readonly typeNames: ReadonlySet<string>;
}

export interface Translation {
  readonly code: string;
  readonly calls: ReadonlySet<string>;
}

interface StackReference {
  readonly text: string;
  readonly tokenCount: number;
}

export function buildAction(source: string, context: TranslateContext): Translation {
  let tokens = readCTokens(source);
  tokens = replaceStackReferences(tokens);
  tokens = removeScannerArguments(tokens);
  tokens = removeCasts(tokens, context);
  tokens = replaceDeclarations(tokens, context);
  tokens = replaceAddressOf(tokens);
  tokens = replaceMacros(tokens);
  tokens = mergeStrings(tokens);

  const renderer = new TokenRenderer(context);
  const parts = tokens.map((_, index) => renderer.render(tokens, index));

  return { code: formatCode(parts), calls: renderer.calls };
}

class TokenRenderer {
  readonly calls = new Set<string>();
  private readonly locals = new Set<string>();
  private readonly context: TranslateContext;

  constructor(context: TranslateContext) {
    this.context = context;
  }

  render(tokens: readonly Token[], index: number): string {
    const token = tokens[index];

    switch (token.kind) {
      case "string":
      case "char":
        return JSON.stringify(parseCLiteral(token.text));
      case "number":
        return token.text.replace(/[uUlL]+$/, "");
      case "punctuator":
        return token.text === "->" ? "." : token.text;
      case "identifier":
        return this.renderIdentifier(tokens, index);
    }
  }

  private renderIdentifier(tokens: readonly Token[], index: number): string {
    const { text } = tokens[index];
    const previous = tokens[index - 1];
    const next = tokens[index + 1];

    if (previous?.text === "let") {
      this.locals.add(text);
    }

    if (previous?.text === "." || previous?.text === "->") {
      return text;
    }

    if (this.locals.has(text)) {
      return text;
    }

    const renamed = RENAMES.get(text);

    if (renamed !== undefined) {
      return renamed;
    }

    const constant = this.context.constants.get(text);

    if (constant !== undefined) {
      return JSON.stringify(constant);
    }

    if (/^T_[A-Z]/.test(text)) {
      return JSON.stringify(text.slice(2));
    }

    if (/^ERRCODE_[A-Z]/.test(text)) {
      return JSON.stringify(text);
    }

    if (next?.text === "(" && !KEYWORDS.has(text)) {
      this.calls.add(text);
    }

    return text;
  }
}

function removeScannerArguments(tokens: readonly Token[]): Token[] {
  const out: Token[] = [];

  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at];

    if (token.text === "pg_yyget_extra" && tokens[at + 2]?.text === "yyscanner") {
      out.push({ kind: "identifier", text: "ctx" });
      at += 3;
    } else if (
      token.text === "," &&
      tokens[at + 1]?.text === "yyscanner" &&
      tokens[at + 2]?.text === ")"
    ) {
      at += 1;
    } else {
      out.push(token);
    }
  }

  return out;
}

function replaceStackReferences(tokens: readonly Token[]): Token[] {
  const out: Token[] = [];

  for (let at = 0; at < tokens.length; at++) {
    const window = tokens
      .slice(at, at + 10)
      .map((token) => token.text)
      .join(" ");

    const reference = findStackReference(window);

    if (reference === undefined) {
      out.push(tokens[at]);
      continue;
    }

    out.push({ kind: "identifier", text: reference.text });
    at += reference.tokenCount - 1;
  }

  return out;
}

function findStackReference(window: string): StackReference | undefined {
  for (const { stack, pattern } of STACK_SLOTS) {
    const match = pattern.exec(window);

    if (match !== null) {
      const { sign, digits } = match.groups!;
      const [text] = match;
      const offset = sign === undefined ? Number(digits) : -Number(digits);

      return { text: getStackSlot(stack, offset), tokenCount: text.split(" ").length };
    }
  }

  for (const { text, pattern } of OWN_SLOTS) {
    const match = pattern.exec(window);

    if (match !== null) {
      const [matched] = match;
      return { text, tokenCount: matched.split(" ").length };
    }
  }

  return undefined;
}

function getStackSlot(stack: string, offset: number): string {
  if (offset === 0) {
    return `${stack}[yytop]`;
  }

  return `${stack}[yytop${offset < 0 ? ` - ${-offset}` : ` + ${offset}`}]`;
}

function isTypeName(text: string, context: TranslateContext): boolean {
  return C_TYPES.has(text) || context.typeNames.has(text);
}

function removeCasts(tokens: readonly Token[], context: TranslateContext): Token[] {
  const out: Token[] = [];

  for (let at = 0; at < tokens.length; at++) {
    const isCall =
      ["identifier", "number"].includes(tokens[at - 1]?.kind ?? "") ||
      [")", "]"].includes(tokens[at - 1]?.text);

    if (tokens[at].text === "(" && !(isCall && !KEYWORDS.has(tokens[at - 1].text))) {
      let cursor = at + 1;
      while (["const", "struct", "unsigned", "signed"].includes(tokens[cursor]?.text)) cursor++;

      if (tokens[cursor]?.kind === "identifier" && isTypeName(tokens[cursor].text, context)) {
        let end = cursor + 1;
        while (tokens[end]?.text === "*") end++;

        if (tokens[end]?.text === ")" && tokens[cursor].text === "void") {
          at = tokens.findIndex((candidate, index) => index > end && candidate.text === ";");
          continue;
        }

        if (tokens[end]?.text === ")") {
          at = end;
          continue;
        }
      }
    }

    out.push(tokens[at]);
  }

  return out;
}

function isStatementStart(previous: Token | undefined): boolean {
  return previous === undefined || ["{", "}", ";"].includes(previous.text);
}

function replaceDeclarations(tokens: readonly Token[], context: TranslateContext): Token[] {
  const out: Token[] = [];

  for (let at = 0; at < tokens.length; at++) {
    if (!isStatementStart(tokens[at - 1])) {
      out.push(tokens[at]);
      continue;
    }

    let cursor = at;

    while (["const", "struct", "static", "unsigned", "signed"].includes(tokens[cursor]?.text))
      cursor++;

    const type = tokens[cursor];
    const after = tokens[cursor + 1];

    const isDeclaration =
      type?.kind === "identifier" &&
      isTypeName(type.text, context) &&
      (after?.text === "*" || after?.kind === "identifier");

    if (!isDeclaration) {
      out.push(tokens[at]);
      continue;
    }

    out.push({ kind: "identifier", text: "let" });
    const declarators: Token[] = [];
    let depth = 0;
    let expectName = true;

    for (cursor = cursor + 1; cursor < tokens.length; cursor++) {
      const token = tokens[cursor];

      depth += getNestingChange(token);

      if (depth === 0 && token.text === ";") {
        break;
      }

      if (expectName && token.text === "*") {
        continue;
      }

      if (expectName && token.kind === "identifier") {
        expectName = false;

        declarators.push(
          token,
          { kind: "punctuator", text: ":" },
          { kind: "identifier", text: "any" },
        );

        continue;
      }

      if (depth === 0 && token.text === ",") {
        expectName = true;
      }

      declarators.push(token);
    }

    out.push(...declarators);
    at = cursor - 1;
  }

  return out;
}

function replaceAddressOf(tokens: readonly Token[]): Token[] {
  const out: Token[] = [];

  for (let at = 0; at < tokens.length; at++) {
    const isUnary = tokens[at].text === "&" && ["(", ","].includes(tokens[at - 1]?.text);

    if (isUnary && tokens[at + 2]?.text === "->") {
      out.push(
        { kind: "punctuator", text: "[" },
        tokens[at + 1],
        { kind: "punctuator", text: "," },
        { kind: "string", text: `"${tokens[at + 3].text}"` },
        { kind: "punctuator", text: "]" },
      );

      at += 3;
    } else if (isUnary && tokens[at + 1]?.kind === "identifier") {
      out.push(
        { kind: "punctuator", text: "[" },
        { kind: "punctuator", text: "{" },
        { kind: "punctuator", text: "}" },
        { kind: "punctuator", text: "," },
        { kind: "string", text: `"${tokens[at + 1].text}"` },
        { kind: "punctuator", text: "]" },
      );

      at += 1;
    } else {
      out.push(tokens[at]);
    }
  }

  return out;
}

function replaceMacros(tokens: readonly Token[]): Token[] {
  const out: Token[] = [];

  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at];
    const next = tokens[at + 1];

    if (token.text === "makeNode" && next?.text === "(") {
      out.push(token, next, { kind: "string", text: `"${tokens[at + 2].text}"` }, tokens[at + 3]);
      at += 3;
    } else if (
      LIST_POSITIONS.has(token.text) &&
      next?.text === "(" &&
      isAssignment(tokens, findClose(tokens, at + 1) + 1)
    ) {
      const close = findClose(tokens, at + 1);

      out.push(
        { kind: "punctuator", text: "(" },
        ...replaceMacros(tokens.slice(at + 2, close)),
        { kind: "punctuator", text: ")" },
        { kind: "punctuator", text: "[" },
        { kind: "number", text: String(LIST_POSITIONS.get(token.text)) },
        { kind: "punctuator", text: "]" },
      );

      at = close;
    } else if (LIST_TYPED_MACROS.has(token.text) && next?.text === "(") {
      const accessor = TYPED_LIST_ACCESSORS.get(token.text);

      if (accessor !== undefined) {
        out.push({ kind: "identifier", text: accessor });
      }

      out.push(next);
      at += 3;
    } else if (PALLOC_MACROS.has(token.text) && next?.text === "(") {
      out.push({ kind: "identifier", text: "palloc_object" }, next, {
        kind: "punctuator",
        text: ")",
      });

      at = findClose(tokens, at + 1);
    } else if (token.text === "IsA" && next?.text === "(") {
      const close = findClose(tokens, at + 1);
      const typeName = tokens[close - 1].text;

      out.push(
        { kind: "identifier", text: "isA" },
        ...replaceMacros(tokens.slice(at + 1, close - 1)),
        {
          kind: "string",
          text: `"${typeName}"`,
        },
        tokens[close],
      );

      at = close;
    } else if (token.text === "foreach" && next?.text === "(") {
      const close = findClose(tokens, at + 1);

      out.push(
        { kind: "identifier", text: "for" },
        next,
        { kind: "identifier", text: "const" },
        tokens[at + 2],
        { kind: "identifier", text: "of" },
        { kind: "identifier", text: "each" },
        { kind: "punctuator", text: "(" },
        ...replaceMacros(tokens.slice(at + 4, close)),
        { kind: "punctuator", text: ")" },
        tokens[close],
      );

      at = close;
    } else if (token.text === "ereport" && next?.text === "(") {
      const close = findClose(tokens, at + 1);
      const comma = tokens.findIndex((candidate, index) => index > at && candidate.text === ",");
      const inner = tokens[comma + 1].text === "(" ? findClose(tokens, comma + 1) : -1;

      const body =
        inner === close - 1
          ? [...tokens.slice(at + 2, comma + 1), ...tokens.slice(comma + 2, inner)]
          : tokens.slice(at + 2, close);

      out.push(token, next, ...replaceMacros(body), tokens[close]);
      at = close;
    } else {
      out.push(token);
    }
  }

  return out;
}

function mergeStrings(tokens: readonly Token[]): Token[] {
  return tokens.flatMap((token, index) => {
    if (token.kind !== "string") {
      return [token];
    }

    if (tokens[index - 1]?.kind === "string") {
      return [];
    }

    const run = [token];

    for (let next = index + 1; tokens[next]?.kind === "string"; next++) {
      run.push(tokens[next]);
    }

    const text = run.map((part) => part.text.slice(1, -1)).join("");

    return [{ kind: "string", text: `"${text}"` }];
  });
}

function formatCode(parts: readonly string[]): string {
  let text = "";

  for (const part of parts) {
    const glue =
      text === "" ||
      /[([.!~]$/.test(text) ||
      /^[)\].,;([]/.test(part) ||
      (part === "(" && /\w$/.test(text))
        ? ""
        : " ";

    text += glue + part;

    if (/^[;{}]$/.test(part)) {
      text += "\n";
    }
  }

  return text
    .replace(/\n\s*\n/g, "\n")
    .replace(/ \n/g, "\n")
    .trim();
}

function isAssignment(tokens: readonly Token[], at: number): boolean {
  return tokens[at]?.text === "=";
}

const C_TYPES = new Set([
  "char",
  "int",
  "bool",
  "unsigned",
  "signed",
  "long",
  "short",
  "void",
  "float",
  "double",
  "int16",
  "int32",
  "int64",
  "uint32",
  "Oid",
]);

const TYPED_LIST_ACCESSORS = new Map([
  ["lfirst_node", "lfirst"],
  ["linitial_node", "linitial"],
  ["lsecond_node", "lsecond"],
  ["lthird_node", "lthird"],
  ["llast_node", "llast"],
]);

const LIST_TYPED_MACROS = new Set(["castNode", ...TYPED_LIST_ACCESSORS.keys()]);

const LIST_POSITIONS = new Map([
  ["linitial", 0],
  ["lsecond", 1],
  ["lthird", 2],
]);

const RENAMES = new Map([
  ["NIL", "null"],
  ["NULL", "null"],
]);

const KEYWORDS = new Set([
  "if",
  "else",
  "for",
  "while",
  "switch",
  "case",
  "default",
  "break",
  "return",
  "let",
  "const",
  "of",
  "true",
  "false",
  "yyvsp",
  "yylsp",
  "yytop",
  "yyval",
  "yyloc",
  "ctx",
]);

const PALLOC_MACROS = new Set(["palloc_object", "palloc0_object"]);

const STACK_SLOTS = [
  { stack: "yyvsp", pattern: /^\( yyvsp \[ (?<sign>- )?(?<digits>\d+) \] \. \w+ \)/ },
  { stack: "yylsp", pattern: /^\( yylsp \[ (?<sign>- )?(?<digits>\d+) \] \)/ },
];

const OWN_SLOTS = [
  { text: "yyval", pattern: /^\( yyval \. \w+ \)/ },
  { text: "yyloc", pattern: /^\( yyloc \)/ },
];
