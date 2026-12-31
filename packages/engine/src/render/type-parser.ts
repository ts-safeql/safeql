export interface Field {
  type: Type;
  optional: boolean;
}

export type Fields = Map<string, Field>;

export interface TupleElement {
  type: Type;
  name: string | null;
}

export type Type =
  | string
  | { kind: "object"; fields: Fields }
  | { kind: "array"; element: Type }
  | { kind: "tuple"; elements: TupleElement[] }
  | { kind: "union"; members: Type[] };

type Shape = Extract<Type, { kind: "object" | "array" | "tuple" }>;

export function matchTypes(first: Type | null, second: Type | null) {
  if (
    first === null ||
    second === null ||
    (second === "any" && typeof first !== "string" && first.kind === "object")
  ) {
    return false;
  }

  return new TypeMatcher().isEqual(first, second);
}

export function matchFields(first: Field, second: Field) {
  return new TypeMatcher().isSameField(first, second);
}

function isUnion(type: Type): type is Extract<Type, { kind: "union" }> {
  return typeof type !== "string" && type.kind === "union";
}

function hasSameKeys(first: Fields, second: Fields) {
  if (first.size !== second.size) {
    return false;
  }

  for (const key of first.keys()) {
    if (!second.has(key)) {
      return false;
    }
  }

  return true;
}

class TypeMatcher {
  private readonly compared = new Map<Type, Map<Type, boolean>>();

  isEqual(first: Type, second: Type): boolean {
    if (first === second) {
      return true;
    }

    if (first === "any" || second === "any") {
      return first !== "never" && second !== "never";
    }

    if (isUnion(first) || isUnion(second)) {
      const left = isUnion(first) ? first.members : [first];
      const right = isUnion(second) ? second.members : [second];

      if (left.length === right.length && left.every((item, i) => this.isEqual(item, right[i]))) {
        return true;
      }

      return this.hasSameMembers(left, right);
    }

    if (typeof first === "string" || typeof second === "string") {
      return false;
    }

    const known = this.compared.get(first) ?? new Map<Type, boolean>();
    const result = known.get(second) ?? this.hasSameShape(first, second);
    this.compared.set(first, known.set(second, result));
    return result;
  }

  private hasSameShape(first: Shape, second: Shape) {
    if (first.kind === "array" || second.kind === "array") {
      return (
        first.kind === "array" &&
        second.kind === "array" &&
        this.isEqual(first.element, second.element)
      );
    }

    if (first.kind === "tuple" || second.kind === "tuple") {
      return (
        first.kind === "tuple" &&
        second.kind === "tuple" &&
        first.elements.length === second.elements.length &&
        first.elements.every(({ type }, index) => this.isEqual(type, second.elements[index].type))
      );
    }

    return (
      hasSameKeys(first.fields, second.fields) && this.hasSameFields(first.fields, second.fields)
    );
  }

  private hasSameFields(first: Fields, second: Fields) {
    for (const [key, field] of first) {
      const other = second.get(key);

      if (!other || !this.isSameField(field, other)) {
        return false;
      }
    }

    return true;
  }

  isSameField(first: Field, second: Field) {
    if (!this.isEqual(first.type, second.type)) {
      return false;
    }

    return first.optional === second.optional || first.type === "any" || second.type === "any";
  }

  private hasSameMembers(left: Type[], right: Type[]) {
    const candidates = new Set(right);
    const unmatched = new Set(right);

    for (const item of left) {
      const match = candidates.has(item) ? item : right.find((other) => this.isEqual(item, other));

      if (match === undefined) {
        return false;
      }

      unmatched.delete(match);
    }

    for (const item of unmatched) {
      if (!left.some((other) => this.isEqual(item, other))) {
        return false;
      }
    }

    return true;
  }
}

const cache = new Map<string, Type | null>();
let cachedLength = 0;

export function parse(text: string): Type | null {
  const cached = cache.get(text);

  if (cached !== undefined) {
    return cached;
  }

  const type = parseType(text);

  if (cache.size >= 1024 || cachedLength + text.length > 1_000_000) {
    cache.clear();
    cachedLength = 0;
  }

  cachedLength += text.length;
  cache.set(text, type);
  return type;
}

export function countOperands(text: string): number | null {
  try {
    return new Parser(text).countOperands();
  } catch (error) {
    if (isUnreadable(error)) {
      return null;
    }

    throw error;
  }
}

function parseType(text: string) {
  try {
    return new Parser(text).parse();
  } catch (error) {
    if (isUnreadable(error)) {
      return null;
    }

    throw error;
  }
}

function isUnreadable(error: unknown) {
  return error instanceof SyntaxError || error instanceof RangeError;
}

export function buildUnion(members: Type[]): Type {
  if (members.some(isUnion)) {
    members = members.flatMap((member) => (isUnion(member) ? member.members : member));
  }

  if (members.includes("never")) {
    members = members.filter((member) => member !== "never");
  }

  if (members.includes("any")) {
    return "any";
  }

  if (members.includes("boolean") || (members.includes("true") && members.includes("false"))) {
    const rest = members.filter((part) => !BOOLEAN_MEMBERS.has(part));
    return rest.length ? { kind: "union", members: ["boolean", ...rest] } : "boolean";
  }

  const [first = "never"] = members;
  return members.every((member) => member === first) ? first : { kind: "union", members };
}

const BOOLEAN_MEMBERS = new Set<Type>(["true", "false", "boolean"]);
const NAME = /[$_\p{ID_Start}][$\p{ID_Continue}]*/u;

const NUMBER =
  /-?(?:0[xX][\da-fA-F](?:_?[\da-fA-F])*|0[bB][01](?:_?[01])*|0[oO][0-7](?:_?[0-7])*|(?:\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[Ee][+-]?\d(?:_?\d)*)?)n?/;

const QUOTED = /"(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)*'/;

const TEMPLATE = /`[^`]*`/;

const TOKEN = new RegExp(
  String.raw`\s*(?:(${NAME.source})|(${NUMBER.source}|${QUOTED.source})|=>|${TEMPLATE.source}|\S|$)`,
  "uy",
);

const MEMBER_ENDS = new Set(["|", ")", ">", "}", "]", ";", ",", ""]);

const UNION_TAKERS = new Set(["=>", "?"]);

const OPERAND_END = /(?:[$\p{ID_Continue}"'`)\]}]|(?<!=)>)$/u;

const GROUPS = new Map([
  ["(", ")"],
  ["{", "}"],
  ["[", "]"],
  ["<", ">"],
]);

class Parser {
  private position = 0;
  private token = "";
  private newline = false;
  private name = false;
  private literal = false;

  constructor(private readonly text: string) {
    this.next();
  }

  parse() {
    const type = this.parseUnion();
    this.assertToken("");
    return type;
  }

  countOperands() {
    let count = 0;

    do {
      this.parsePostfix();
      count++;
    } while (this.readToken("|") || this.readToken("&"));

    this.assertToken("");
    return count;
  }

  private next() {
    TOKEN.lastIndex = this.position;
    const match = TOKEN.exec(this.text);

    if (!match) {
      throw new SyntaxError();
    }

    const previous = this.token;
    this.position = TOKEN.lastIndex;
    const [raw, name, literal] = match;
    this.newline = /[\r\n]/.test(raw);
    this.name = name !== undefined;
    this.literal = literal !== undefined;
    this.token = name ?? literal ?? raw.trim();
    return previous;
  }

  private readToken(token: string) {
    if (this.token !== token) {
      return false;
    }

    this.next();
    return true;
  }

  private assertToken(token: string) {
    if (!this.readToken(token)) {
      throw new SyntaxError();
    }
  }

  private parseUnion(): Type {
    const first = this.parseMember();

    if (!this.readToken("|")) {
      return first;
    }

    const members = [first];

    do {
      members.push(this.parseMember());
    } while (this.readToken("|"));

    return buildUnion(members);
  }

  private parseMember(): Type {
    const readMember = () => {
      const type = this.parsePostfix();
      return this.newline || MEMBER_ENDS.has(this.token) ? type : null;
    };

    return this.attempt(readMember) ?? this.readOpaqueText();
  }

  private attempt<T>(read: () => T | null): T | null {
    const { position, token, newline, name, literal } = this;

    try {
      const result = read();

      if (result !== null) {
        return result;
      }
    } catch (error) {
      if (!isUnreadable(error)) {
        throw error;
      }
    }

    Object.assign(this, { position, token, newline, name, literal });
    return null;
  }

  private readOpaqueText(): string {
    const start = this.position - this.token.length;
    let end = start;
    let takesUnion = false;

    while (!MEMBER_ENDS.has(this.token) || (takesUnion && this.token === "|")) {
      takesUnion ||= UNION_TAKERS.has(this.token);
      end = this.readGroup();
    }

    if (end === start) {
      throw new SyntaxError();
    }

    const text = this.text.slice(start, end);

    if (!OPERAND_END.test(text)) {
      throw new SyntaxError();
    }

    return text;
  }

  private readGroup(): number {
    const close = GROUPS.get(this.token);
    let end = this.position;
    this.next();

    if (close !== undefined) {
      while (this.token !== close) {
        if (this.token === "") {
          throw new SyntaxError();
        }

        this.readGroup();
      }

      end = this.position;
      this.next();
    }

    return end;
  }

  private parsePostfix(): Type {
    let type = this.parsePrimary();

    while (this.readToken("[")) {
      this.assertToken("]");
      type = { kind: "array", element: type };
    }

    return type;
  }

  private parsePrimary(): Type {
    const start = this.position - this.token.length;

    if (this.readToken("(")) {
      const type = this.parseUnion();
      this.assertToken(")");
      return type;
    }

    if (this.readToken("{")) {
      return this.parseObject();
    }

    if (this.token === "[") {
      return this.attempt(() => this.parseTuple()) ?? this.text.slice(start, this.readGroup());
    }

    if (this.literal) {
      return parseLiteral(this.next());
    }

    const name = this.parseIdentifier();

    if (name === "Array" && this.readToken("<")) {
      const element = this.parseUnion();
      this.assertToken(">");
      return { kind: "array", element };
    }

    let path = name;

    while (this.readToken(".")) {
      path += "." + this.parseIdentifier();
    }

    return this.token === "<" ? this.text.slice(start, this.readGroup()) : path;
  }

  private parseIdentifier() {
    if (!this.name) {
      throw new SyntaxError();
    }

    return this.next();
  }

  private parseTuple(): Type {
    const elements: TupleElement[] = [];
    this.assertToken("[");

    while (!this.readToken("]")) {
      const name = this.attempt(() => this.parseElementName());
      elements.push({ type: this.parseUnion(), name });

      if (this.token !== "]") {
        this.assertToken(",");
      }
    }

    return { kind: "tuple", elements };
  }

  private parseElementName() {
    const name = this.parseIdentifier();
    return this.readToken(":") ? name : null;
  }

  private parseObject(): Type {
    const fields: Fields = new Map();

    while (!this.readToken("}")) {
      const key = this.literal ? parseLiteral(this.next(), true) : this.parseIdentifier();

      if (fields.has(key)) {
        throw new SyntaxError();
      }

      const optional = this.readToken("?");
      this.assertToken(":");
      fields.set(key, { type: this.parseUnion(), optional });

      if (this.token !== "}" && !this.readToken(";") && !this.readToken(",") && !this.newline) {
        throw new SyntaxError();
      }
    }

    return { kind: "object", fields };
  }
}

const ESCAPES = new Map(
  Object.entries({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", "0": "\0" }),
);

const QUOTED_OR_TEMPLATE = new RegExp(`${TEMPLATE.source}|${QUOTED.source}`, "g");

export function toDoubleQuoted(text: string): string {
  return text.replace(QUOTED_OR_TEMPLATE, (quoted) => {
    return quoted.startsWith("'") ? (parse(quoted) ?? quoted).toString() : quoted;
  });
}

function parseLiteral(text: string, key?: boolean) {
  if (text.charAt(0) !== "'" && text.charAt(0) !== '"') {
    if (key && (text.startsWith("-") || text.endsWith("n"))) {
      throw new SyntaxError();
    }

    const digits = text.replaceAll("_", "");

    if (digits.endsWith("n")) {
      return String(BigInt(digits.slice(0, -1))) + "n";
    }

    const number = Number(digits);

    if (!Number.isFinite(number)) {
      throw new SyntaxError();
    }

    return String(number);
  }

  const value = text
    .slice(1, -1)
    .replace(/\\(u\{[\da-fA-F]+\}|u[\da-fA-F]{4}|x[\da-fA-F]{2}|.)/g, (_, code: string) => {
      if (code.length === 1) {
        if (/[ux1-9]/.test(code)) {
          throw new SyntaxError();
        }

        return ESCAPES.get(code) ?? code;
      }

      return String.fromCodePoint(parseInt(code.slice(1).replace("{", ""), 16));
    });

  return key ? value : JSON.stringify(value);
}
