export type TreeValue =
  | Readonly<{ tag: string; fields: ReadonlyMap<string, TreeValue> }>
  | readonly TreeValue[]
  | string
  | number
  | boolean
  | null;

export type TreeNode = Extract<TreeValue, { readonly tag: string }>;

type Token =
  | { readonly kind: "{" | "}" | "(" | ")" }
  | { readonly kind: "field"; readonly text: string }
  | { readonly kind: "word"; readonly text: string; readonly quoted: boolean };

export function parseNodeText(text: string): TreeValue {
  const reader = new NodeTextReader(listTokens(text));
  const value = reader.readValue();
  reader.assertDone();
  return value;
}

export function isTreeNode(value: TreeValue | undefined): value is TreeNode {
  return typeof value === "object" && value !== null && "tag" in value;
}

export function listTreeNodes(value: TreeValue | undefined): TreeNode[] {
  const found: TreeNode[] = [];
  const pending: (TreeValue | undefined)[] = [value];

  while (pending.length > 0) {
    const next = pending.pop();

    if (Array.isArray(next)) {
      pending.push(...next);
    } else if (isTreeNode(next)) {
      found.push(next);
      pending.push(...next.fields.values());
    }
  }

  return found;
}

const NUMBER_LIST_KINDS = new Set(["i", "o", "b", "x"]);

class NodeTextReader {
  private readonly tokens: readonly Token[];
  private position = 0;

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  readValue(): TreeValue {
    const token = this.readToken();

    switch (token.kind) {
      case "{":
        return this.readNode();
      case "(":
        return this.readList();
      case "word":
        return toScalar(token);
      default:
        throw new Error(`unexpected "${token.kind}" at token ${this.position - 1}`);
    }
  }

  assertDone(): void {
    if (this.position !== this.tokens.length) {
      throw new Error(`trailing text at token ${this.position}`);
    }
  }

  private readNode(): TreeNode {
    const tag = this.readToken();

    if (tag.kind !== "word") {
      throw new Error(`a node has no tag at token ${this.position - 1}`);
    }

    const fields = new Map<string, TreeValue>();
    let name = "";
    let values: TreeValue[] = [];

    for (let next = this.getNext(); next.kind !== "}"; next = this.getNext()) {
      if (next.kind === "field") {
        fields.set(name, toFieldValue(values));
        this.readToken();
        name = next.text;
        values = [];
      } else if (isDatumStart(next) && values.some(isNumber)) {
        this.readToken();
        values.push(this.readDatum());
      } else {
        values.push(this.readValue());
      }
    }

    this.readToken();
    fields.set(name, toFieldValue(values));
    return { tag: tag.text, fields };
  }

  private readList(): readonly TreeValue[] {
    const first = this.getNext();
    const numbers = first.kind === "word" && !first.quoted && NUMBER_LIST_KINDS.has(first.text);

    if (numbers) {
      this.readToken();
    }

    const items: TreeValue[] = [];

    while (this.getNext().kind !== ")") {
      items.push(this.readValue());
    }

    this.readToken();
    return items;
  }

  private readDatum(): string {
    const rest = this.tokens.slice(this.position);
    const end = rest.findIndex((token) => token.kind === "word" && token.text === "]");

    if (end === -1) {
      throw new Error("a datum has no closing bracket");
    }

    this.position += end + 1;

    return rest
      .slice(0, end)
      .map((token) => ("text" in token ? token.text : token.kind))
      .join(" ");
  }

  private getNext(): Token {
    const token = this.tokens[this.position];

    if (token === undefined) {
      throw new Error("the node text ended early");
    }

    return token;
  }

  private readToken(): Token {
    const token = this.getNext();
    this.position++;
    return token;
  }
}

function toFieldValue(values: readonly TreeValue[]): TreeValue {
  const [only = null, ...others] = values;
  return others.length === 0 ? only : values;
}

function isNumber(value: TreeValue): value is number {
  return typeof value === "number";
}

function isDatumStart(token: Token): boolean {
  return token.kind === "word" && token.text === "[" && !token.quoted;
}

function toScalar(token: Extract<Token, { kind: "word" }>): TreeValue {
  if (token.quoted) {
    return token.text;
  }

  switch (token.text) {
    case "<>":
      return null;
    case "true":
      return true;
    case "false":
      return false;
    default:
      return /^-?\d+(\.\d+)?$/.test(token.text) ? Number(token.text) : token.text;
  }
}

function listTokens(text: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;

  while (index < text.length) {
    const char = text[index];

    if (isSpace(char)) {
      index++;
    } else if (isBracket(char)) {
      tokens.push({ kind: char });
      index++;
    } else {
      const start = index;
      let word = "";

      while (index < text.length && !isSpace(text[index]) && !isBracket(text[index])) {
        index += text[index] === "\\" ? 1 : 0;
        word += text[index] ?? "";
        index++;
      }

      tokens.push(toWordToken(word, text[start]));
    }
  }

  return tokens;
}

function toWordToken(word: string, first: string): Token {
  if (first === ":" && word.length > 1) {
    return { kind: "field", text: word.slice(1) };
  }

  const quoted = first === '"' && word.length >= 2 && word.endsWith('"');
  return { kind: "word", text: quoted ? word.slice(1, -1) : word, quoted };
}

function isSpace(char: string | undefined): boolean {
  return /\s/.test(char ?? "");
}

function isBracket(char: string): char is "{" | "}" | "(" | ")" {
  return BRACKETS.has(char);
}

const BRACKETS: ReadonlySet<string> = new Set(["{", "}", "(", ")"]);
