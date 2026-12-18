import type { Field, Headers } from "../generator/headers.ts";
import type { NodeText, NodeTextNode, NodeTextToken } from "./node-text";

export type Json = string | number | boolean | Json[] | { [key: string]: Json };

type JsonObject = { [key: string]: Json };

type Struct = {
  readonly name: string;
  readonly fields: ReadonlyMap<string, Field>;
};

export class NodeJsonWriter {
  private readonly structs: ReadonlyMap<string, Struct>;
  private readonly enums: Headers["enums"];

  constructor(headers: Headers) {
    this.enums = headers.enums;

    this.structs = new Map(
      [...headers.structs].map(([name, fields]) => {
        return [
          name.toUpperCase(),
          { name, fields: new Map(fields.map((field) => [field.name, field])) },
        ];
      }),
    );
  }

  writeStatements(text: NodeText): Json[] {
    return text === null ? [] : readList(text).map((item) => this.writeStruct(readNode(item)));
  }

  private writeStruct(node: NodeTextNode): JsonObject {
    const struct = this.findStruct(node.type);

    switch (struct.name) {
      case "A_Const":
        return this.writeConstant(node);
      case "A_Expr":
        return this.writeFields(node, { kind: this.readExpressionKind(node) });
      case "BoolExpr":
        return this.writeFields(node, { boolop: this.readBoolOperator(node) });
      case "SelectStmt":
        return addDefaultLimitOption(this.writeFields(node, {}));
      default:
        return this.writeFields(node, {});
    }
  }

  private writeFields(node: NodeTextNode, written: JsonObject): JsonObject {
    const struct = this.findStruct(node.type);

    for (const [name, value] of Object.entries(groupEmbeddedFields(struct, node.fields))) {
      if (Object.hasOwn(written, name) || (!struct.fields.has(name) && name === readWord(value))) {
        continue;
      }

      const field = struct.fields.get(name);

      if (field === undefined) {
        throw new Error(`${struct.name} has no field ${name}`);
      }

      const json = this.writeField(field, value);

      if (json !== undefined) {
        written[name] = json;
      }
    }

    return written;
  }

  private writeField(field: Field, value: NodeText): Json | undefined {
    if (value === null) {
      return undefined;
    }

    switch (field.kind) {
      case "node":
        return this.writeNode(value);
      case "struct":
        return this.writeStruct(readNode(value));
      case "embedded":
        return this.writeStruct(readNode(value));
      case "list":
        return readList(value).map((item) => this.writeNode(item));
      case "string":
      case "char":
        return readToken(value).text || undefined;
      case "bool":
        return readToken(value).text === "true" || undefined;
      case "int":
      case "float":
        return Number(readToken(value).text) || undefined;
      case "enum":
        return this.readEnumMember(field.type, Number(readToken(value).text));
      case "value":
        throw new Error(`cannot write the ${field.kind} field ${field.name}`);
    }
  }

  private writeNode(value: NodeText): JsonObject {
    if (value === null) {
      return {};
    }

    if (Array.isArray(value)) {
      return {
        List: value.length === 0 ? {} : { items: value.map((item) => this.writeNode(item)) },
      };
    }

    if ("kind" in value) {
      return {
        [value.kind]:
          value.kind === "Boolean" ? { boolval: value.text === "true" } : writeConstantValue(value),
      };
    }

    const node = readNode(value);

    return { [this.findStruct(node.type).name]: this.writeStruct(node) };
  }

  private writeConstant(node: NodeTextNode): JsonObject {
    const written: JsonObject = {};
    const value = readField(node, "val");
    const location = readField(node, "location");

    if (readField(node, "NULL") !== undefined) {
      written.isnull = true;
    } else if (value !== undefined) {
      const token = readToken(value);
      written[CONSTANT_MEMBERS[token.kind]] = writeConstantValue(token);
    }

    if (location !== undefined && Number(readToken(location).text) !== 0) {
      written.location = Number(readToken(location).text);
    }

    return written;
  }

  private readExpressionKind(node: NodeTextNode): string {
    const kinds = this.enums.get("A_Expr_Kind") ?? new Map<string, number>();
    const word = Object.keys(node.fields).find((name) => name === readWord(node.fields[name]));

    if (word === undefined) {
      return "AEXPR_OP";
    }

    const kind = [`AEXPR_${word}`, `AEXPR_OP_${word}`].find((name) => kinds.has(name));

    if (kind === undefined) {
      throw new Error(`no A_Expr kind is printed as ${word}`);
    }

    return kind;
  }

  private readBoolOperator(node: NodeTextNode): string {
    const operator = `${readToken(readField(node, "boolop") ?? null).text.toUpperCase()}_EXPR`;

    if (!this.enums.get("BoolExprType")?.has(operator)) {
      throw new Error(`no BoolExpr operator is named ${operator}`);
    }

    return operator;
  }

  private readEnumMember(type: string, value: number): string {
    for (const [member, number] of this.enums.get(type) ?? []) {
      if (number === value) {
        return member;
      }
    }

    throw new Error(`${type} has no member ${value}`);
  }

  private findStruct(label: string): Struct {
    const struct = this.structs.get(label);

    if (struct === undefined) {
      throw new Error(`no node is printed as ${label}`);
    }

    return struct;
  }
}

function addDefaultLimitOption(statement: JsonObject): JsonObject {
  const hasLimit = "limitCount" in statement || "limitOffset" in statement;

  if (statement.limitOption === "LIMIT_OPTION_COUNT" && !hasLimit) {
    statement.limitOption = "LIMIT_OPTION_DEFAULT";
  }

  return statement;
}

function writeConstantValue(token: NodeTextToken): JsonObject {
  switch (token.kind) {
    case "Integer":
      return Number(token.text) === 0 ? {} : { ival: Number(token.text) };
    case "Boolean":
      return token.text === "true" ? { boolval: true } : {};
    case "Float":
    case "String":
    case "BitString":
      return { [CONSTANT_MEMBERS[token.kind]]: token.text };
    case "Word":
      throw new Error(`${token.text} is not a constant`);
  }
}

function groupEmbeddedFields(
  struct: Struct,
  fields: Readonly<Record<string, NodeText>>,
): Record<string, NodeText> {
  const grouped: Record<string, NodeText> = {};
  const embedded = new Map<string, Record<string, NodeText>>();

  for (const [name, value] of Object.entries(fields)) {
    const [outer, inner] = name.split(/\.(.*)/s);

    if (inner === undefined) {
      grouped[name] = value;
    } else {
      embedded.set(outer, { ...embedded.get(outer), [inner]: value });
    }
  }

  for (const [outer, group] of embedded) {
    const type = struct.fields.get(outer)?.type ?? outer;
    grouped[outer] = { type: type.toUpperCase(), fields: group };
  }

  return grouped;
}

function readField(node: NodeTextNode, name: string): NodeText | undefined {
  return Object.hasOwn(node.fields, name) ? node.fields[name] : undefined;
}

function readNode(value: NodeText): NodeTextNode {
  if (value === null || Array.isArray(value) || !("type" in value)) {
    throw new Error("expected a node");
  }

  return value;
}

function readList(value: NodeText): readonly NodeText[] {
  if (!Array.isArray(value)) {
    throw new Error("expected a list");
  }

  return value;
}

function readToken(value: NodeText): NodeTextToken {
  if (value === null || Array.isArray(value) || !("kind" in value)) {
    throw new Error("expected a token");
  }

  return value;
}

function readWord(value: NodeText | undefined): string | undefined {
  return value !== undefined && value !== null && !Array.isArray(value) && "kind" in value
    ? value.text
    : undefined;
}

const CONSTANT_MEMBERS = {
  Integer: "ival",
  Float: "fval",
  Boolean: "boolval",
  String: "sval",
  BitString: "bsval",
  Word: "",
} as const satisfies Record<NodeTextToken["kind"], string>;
