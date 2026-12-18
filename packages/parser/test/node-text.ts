import { unwrapNodeText } from "./node-text-lines";

export type NodeTextToken = {
  readonly kind: "Integer" | "Float" | "Boolean" | "String" | "BitString" | "Word";
  readonly text: string;
};

export type NodeText =
  | { readonly type: string; readonly fields: Readonly<Record<string, NodeText>> }
  | readonly NodeText[]
  | NodeTextToken
  | null;

export type NodeTextNode = Extract<NodeText, { readonly type: string }>;

export function readNodeTexts(detail: Uint8Array): NodeText[] {
  const readings = unwrapNodeText(detail).map(readText);
  const trees = readings.flatMap((reading) => ("tree" in reading ? [reading.tree] : []));
  const [first] = readings;

  if (trees.length === 0 && "error" in first) {
    throw first.error;
  }

  return trees;
}

const KIND_WORD = /^[A-Z_]+$/;
const LIST_MARKERS = new Set(["i", "o", "x", "b"]);
const INT32_MIN = -(2 ** 31);
const INT32_MAX = 2 ** 31 - 1;

const TOKEN_KINDS: ReadonlyArray<{ kind: NodeTextToken["kind"]; pattern: RegExp }> = [
  { kind: "Integer", pattern: /^[+-]?\d+$/ },
  { kind: "Float", pattern: /^[+-]?(\d|\.\d)/ },
  { kind: "Boolean", pattern: /^(true|false)$/ },
  { kind: "String", pattern: /^"[^]*"$/ },
  { kind: "BitString", pattern: /^[bx]/ },
];

class NodeTextReader {
  private readonly tokens: string[];
  private position = 0;

  constructor(text: string) {
    this.tokens = splitTokens(text);
  }

  read(): NodeText {
    const value = this.readValue(this.next());

    if (this.position < this.tokens.length) {
      throw new Error(`unexpected ${this.tokens[this.position]} after the node text`);
    }

    return value;
  }

  private next(): string {
    const token = this.tokens[this.position++];

    if (token === undefined) {
      throw new Error("the node text ends too early");
    }

    return token;
  }

  private readValue(token: string): NodeText {
    switch (token) {
      case "{":
        return this.readNode();
      case "(":
        return this.readList();
      case "<>":
        return null;
      case ")":
      case "}":
        throw new Error(`unexpected ${token} in the node text`);
      default:
        return readToken(token);
    }
  }

  private readNode(): NodeTextNode {
    const type = this.next();
    const fields = new Map<string, NodeText>();

    for (let token = this.next(); token !== "}"; token = this.next()) {
      if (token.startsWith(":")) {
        fields.set(token.slice(1), this.readValue(this.next()));
      } else if (KIND_WORD.test(token)) {
        fields.set(token, readToken(token));
      } else {
        throw new Error(`unexpected ${token} in a ${type} node`);
      }
    }

    return { type, fields: Object.fromEntries(fields) };
  }

  private readList(): NodeText[] {
    const items: NodeText[] = [];
    let token = this.next();

    if (LIST_MARKERS.has(token)) {
      token = this.next();
    }

    for (; token !== ")"; token = this.next()) items.push(this.readValue(token));

    return items;
  }
}

function splitTokens(text: string): string[] {
  return [...text.matchAll(/[(){}]|(?:\\[^]?|[^ \n\t(){}\\])+/g)].map(([token]) => token);
}

function readToken(token: string): NodeTextToken {
  const kind = findTokenKind(token);
  return { kind, text: removeBackslashes(kind === "String" ? token.slice(1, -1) : token) };
}

function findTokenKind(token: string): NodeTextToken["kind"] {
  const kind = TOKEN_KINDS.find(({ pattern }) => pattern.test(token))?.kind ?? "Word";
  const value = Number(token);
  return kind === "Integer" && (value < INT32_MIN || value > INT32_MAX) ? "Float" : kind;
}

function removeBackslashes(token: string): string {
  return token.replace(/\\([^])/g, "$1");
}

function readText(text: string): { tree: NodeText } | { error: unknown } {
  try {
    return { tree: new NodeTextReader(text).read() };
  } catch (error) {
    return { error };
  }
}
