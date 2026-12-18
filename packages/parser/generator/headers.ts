import { type Token, type TokenKind, readCTokens } from "./c-tokens.ts";

export type FieldKind =
  | "node"
  | "struct"
  | "embedded"
  | "list"
  | "string"
  | "char"
  | "bool"
  | "int"
  | "float"
  | "enum"
  | "value";

export interface Field {
  readonly name: string;
  readonly kind: FieldKind;
  readonly type: string;
}

export interface Headers {
  readonly structs: ReadonlyMap<string, readonly Field[]>;
  readonly enums: ReadonlyMap<string, ReadonlyMap<string, number>>;
  readonly constants: ReadonlyMap<string, number | string>;
  readonly typeNames: ReadonlySet<string>;
}

interface RawField {
  readonly name: string;
  readonly type: string;
  readonly pointers: number;
  readonly union: boolean;
}

interface KindLookup {
  readonly enumNames: ReadonlySet<string>;
  readonly structs: ReadonlyMap<string, readonly RawField[]>;
}

type Lookup = (name: string) => number | string | undefined;

interface EnumCollection {
  readonly enums: Map<string, Map<string, number>>;
  readonly evaluateDefine: Lookup;
}

interface StructCollection {
  readonly structs: Map<string, RawField[]>;
  readonly typeNames: Set<string>;
}

export function readHeaders(
  sources: readonly string[],
  systemConstants: ReadonlyMap<string, number>,
): Headers {
  const structs = new Map<string, RawField[]>();
  const enums = new Map<string, Map<string, number>>();
  const rawDefines = new Map<string, string>();
  const typeNames = new Set<string>();

  for (const source of sources) collectDefines(source, rawDefines);
  for (const [name, value] of systemConstants) rawDefines.set(name, String(value));
  const evaluateDefine = buildLookup(rawDefines, enums);

  for (const source of sources) {
    const tokens = readCTokens(source);
    collectEnums(tokens, { enums, evaluateDefine });
    collectStructs(tokens, { structs, typeNames });
  }

  for (const name of enums.keys()) typeNames.add(name);

  const constants = new Map([
    ...evaluateDefines(rawDefines, evaluateDefine),
    ...[...enums.values()].flatMap((members) => [...members]),
  ]);

  const lookup = { enumNames: new Set(enums.keys()), structs };

  const typed = new Map(
    [...structs].map(([name, fields]) => {
      const typedFields = fields
        .filter((field) => /^[A-Za-z_]\w*$/.test(field.name))
        .map((field) => ({
          name: field.name,
          type: field.type,
          kind: getFieldKind(field, lookup),
        }));

      return [name, typedFields];
    }),
  );

  return { structs: typed, enums, constants, typeNames };
}

const INTEGER_TYPES = new Set([
  "int",
  "int16",
  "int32",
  "int64",
  "uint16",
  "uint32",
  "uint64",
  "long",
  "Oid",
  "ParseLoc",
  "AttrNumber",
  "Index",
  "bits32",
  "AclMode",
  "SubTransactionId",
  "RelFileNumber",
  "StrategyNumber",
  "TimeLineID",
  "int8",
  "uint8",
  "Size",
]);

const FLOAT_TYPES = new Set(["double", "float", "Cost", "Cardinality", "Selectivity"]);

function getFieldKind(field: RawField, lookup: KindLookup): FieldKind {
  if (field.union) {
    return "value";
  }

  return field.pointers === 0 ? getValueKind(field, lookup) : getPointerKind(field, lookup);
}

function getValueKind(field: RawField, lookup: KindLookup): FieldKind {
  switch (field.type) {
    case "char":
      return "char";
    case "bool":
      return "bool";
    default:
      break;
  }

  if (lookup.enumNames.has(field.type)) {
    return "enum";
  }

  if (INTEGER_TYPES.has(field.type)) {
    return "int";
  }

  if (FLOAT_TYPES.has(field.type)) {
    return "float";
  }

  return lookup.structs.has(field.type) ? "embedded" : "int";
}

function getPointerKind(field: RawField, lookup: KindLookup): FieldKind {
  switch (field.type) {
    case "char":
      return "string";
    case "List":
      return "list";
    case "Node":
    case "Expr":
      return "node";
    default:
      return lookup.structs.has(field.type) ? "struct" : "node";
  }
}

function collectDefines(source: string, defines: Map<string, string>): void {
  const joined = source.replace(/\\\n/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ");

  for (const match of joined.matchAll(
    /^#define[ \t]+(?<name>[A-Za-z_][A-Za-z0-9_]*)(?:[ \t]+(?<value>.*))?$/gm,
  )) {
    const { name, value } = match.groups!;
    const text = (value ?? "").trim();

    if (text !== "") {
      defines.set(name, text);
    }
  }
}

function buildLookup(
  raw: ReadonlyMap<string, string>,
  enums: ReadonlyMap<string, ReadonlyMap<string, number>>,
): Lookup {
  const visiting = new Set<string>();

  const evaluate: Lookup = (name) => {
    for (const members of enums.values()) {
      if (members.has(name)) {
        return members.get(name);
      }
    }

    const text = raw.get(name);

    if (text === undefined || visiting.has(name)) {
      return undefined;
    }

    visiting.add(name);
    const value = evaluateExpression(text, evaluate);
    visiting.delete(name);
    return value;
  };

  return evaluate;
}

function evaluateDefines(
  raw: ReadonlyMap<string, string>,
  evaluate: Lookup,
): Map<string, number | string> {
  return new Map(
    [...raw.keys()].flatMap((name) => {
      const value = evaluate(name);
      return value === undefined ? [] : [[name, value] as const];
    }),
  );
}

function evaluateExpression(text: string, lookup: Lookup): number | string | undefined {
  const tokens = readCTokens(text);
  const [only] = tokens;

  if (tokens.length === 1 && LITERAL_KINDS.has(only.kind)) {
    return parseCLiteral(only.text);
  }

  const parts = tokens.map((token) => evaluateToken(token, lookup));

  if (parts.includes(undefined)) {
    return undefined;
  }

  try {
    const value: unknown = new Function(`return (${parts.join(" ")});`)();
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function evaluateToken(token: Token, lookup: Lookup): string | undefined {
  switch (token.kind) {
    case "identifier": {
      const value = lookup(token.text);
      return typeof value === "number" ? String(value) : undefined;
    }
    case "number":
      return String(Number(token.text.replace(/[uUlL]+$/, "")));
    case "char":
      return String(parseCLiteral(token.text).charCodeAt(0));
    case "punctuator":
      return /^[-+*/()|&~<>^ ]+$/.test(token.text) ? token.text : undefined;
    case "string":
      return undefined;
  }
}

export function parseCLiteral(literal: string): string {
  return JSON.parse(
    '"' +
      literal
        .slice(1, -1)
        .replace(/\\'/g, "'")
        .replace(
          /\\([0-7]{1,3})/g,
          (_, octal: string) => `\\u${parseInt(octal, 8).toString(16).padStart(4, "0")}`,
        )
        .replace(/\\x([0-9A-Fa-f]{1,2})/g, (_, hex: string) => `\\u${hex.padStart(4, "0")}`)
        .replace(/\\v/g, "\\u000b")
        .replace(/\\a/g, "\\u0007")
        .replace(/\\\?/g, "?") +
      '"',
  );
}

function collectEnums(tokens: readonly Token[], { enums, evaluateDefine }: EnumCollection): void {
  for (let at = 0; at < tokens.length; at++) {
    if (tokens[at].text !== "enum") {
      continue;
    }

    let cursor = at + 1;
    const tagName = tokens[cursor].kind === "identifier" ? tokens[cursor++].text : undefined;

    if (tokens[cursor].text !== "{") {
      continue;
    }

    const close = findClose(tokens, cursor);
    const members = new Map<string, number>();
    let next = 0;

    for (const member of splitTopLevel(tokens.slice(cursor + 1, close), ",")) {
      if (member.length === 0) {
        continue;
      }

      const [{ text: name }, assignment] = member;

      if (assignment?.text === "=") {
        const value = evaluateExpression(
          member
            .slice(2)
            .map((token) => token.text)
            .join(" "),
          (other) => members.get(other) ?? evaluateDefine(other),
        );

        if (value === undefined) {
          throw new Error(`cannot evaluate enum member ${name}`);
        }

        if (typeof value === "number") {
          next = value;
        }

        if (typeof value === "string" && value.length === 1) {
          next = value.charCodeAt(0);
        }
      }

      members.set(name, next);
      next++;
    }

    const after = tokens[close + 1];
    const typedefName = after?.kind === "identifier" ? after.text : undefined;
    const name = typedefName ?? tagName;

    if (name !== undefined) {
      enums.set(name, members);
    }

    at = close;
  }
}

function collectStructs(tokens: readonly Token[], { structs, typeNames }: StructCollection): void {
  for (let at = 0; at < tokens.length; at++) {
    if (tokens[at].text === "typedef") {
      let end = at + 1;

      while (tokens[end].text !== ";")
        end = tokens[end].text === "{" ? findClose(tokens, end) + 1 : end + 1;

      const last = tokens[end - 1];

      if (last.kind === "identifier") {
        typeNames.add(last.text);
      }
    }

    if (tokens[at].text !== "struct" || tokens[at + 1]?.kind !== "identifier") {
      continue;
    }

    const name = tokens[at + 1].text;

    if (tokens[at + 2]?.text !== "{") {
      continue;
    }

    const close = findClose(tokens, at + 2);
    structs.set(name, readFields(tokens.slice(at + 3, close)));
    typeNames.add(name);
    at = close;
  }
}

function readFields(tokens: readonly Token[]): RawField[] {
  return splitTopLevel(removeAttributes(tokens), ";").flatMap((declaration) => {
    const words = declaration.filter((token) => !QUALIFIERS.has(token.text));

    if (words.length < 2) {
      return [];
    }

    const [first] = words;
    const union = first.text === "union";
    const typeTokens = union ? words.slice(1) : words;
    const bracket = typeTokens.findIndex((token) => token.text === "[");
    const declarator = bracket === -1 ? typeTokens : typeTokens.slice(0, bracket);
    const [{ text: type }] = declarator;
    const name = declarator[declarator.length - 1].text;

    const pointers =
      declarator.filter((token) => token.text === "*").length + (bracket === -1 ? 0 : 1);

    if (name === "type" && type === "NodeTag") {
      return [];
    }

    if (type === "Expr" && pointers === 0) {
      return [];
    }

    return [{ name, type, pointers, union }];
  });
}

function removeAttributes(tokens: readonly Token[]): Token[] {
  const kept: Token[] = [];

  for (let at = 0; at < tokens.length; at++) {
    if (tokens[at].text === "pg_node_attr") {
      at = findClose(tokens, at + 1);
      continue;
    }

    kept.push(tokens[at]);
  }

  return kept;
}

export function findClose(tokens: readonly Token[], open: number): number {
  const openText = tokens[open].text;
  const closeText = BRACKETS.get(openText);
  let depth = 0;

  for (let at = open; at < tokens.length; at++) {
    if (tokens[at].text === openText) {
      depth++;
    } else if (tokens[at].text === closeText && --depth === 0) {
      return at;
    }
  }

  throw new Error(`unbalanced ${openText}`);
}

export function splitTopLevel(tokens: readonly Token[], separator: string): Token[][] {
  const parts: Token[][] = [[]];
  let depth = 0;

  for (const token of tokens) {
    depth += getNestingChange(token);

    if (depth === 0 && token.text === separator) {
      parts.push([]);
    } else {
      parts[parts.length - 1].push(token);
    }
  }

  return parts;
}

export function getNestingChange(token: Token): number {
  if (BRACKETS.has(token.text)) {
    return 1;
  }

  return CLOSING_BRACKETS.has(token.text) ? -1 : 0;
}

const QUALIFIERS = new Set(["const", "struct"]);

const BRACKETS: ReadonlyMap<string, string> = new Map([
  ["{", "}"],
  ["(", ")"],
  ["[", "]"],
]);

const CLOSING_BRACKETS: ReadonlySet<string> = new Set(BRACKETS.values());

const LITERAL_KINDS: ReadonlySet<TokenKind> = new Set(["char", "string"]);
