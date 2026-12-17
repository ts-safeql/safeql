import { NODE_WRITERS } from "./generated/nodes";
import type { Node, Value } from "./nodes";

export type Json = Record<string, Value>;

export interface Write {
  readonly node: (value: Value) => Json;
  readonly struct: (value: Node) => Json;
  readonly list: (value: readonly Value[]) => Json[];
  readonly char: (value: Value) => string | undefined;
  readonly value: (out: Json, value: Value) => void;
}

const WRITE: Write = {
  node: wrap,
  struct: toJson,
  list: (value) => value.map(wrap),
  char: readChar,
  value: (out, value) => {
    out[CONSTANT_MEMBERS[value.node.type]] = toJson(value.node);
  },
};

export function toJson(node: Node): Json {
  return NODE_WRITERS[node.type](node, WRITE);
}

const NO_CHARS = new Set(["", "\0"]);

const CONSTANT_MEMBERS: Readonly<Record<string, string>> = {
  Integer: "ival",
  Float: "fval",
  Boolean: "boolval",
  String: "sval",
  BitString: "bsval",
};

function wrap(value: Value): Json {
  if (value === null) {
    return {};
  }

  if (Array.isArray(value)) {
    return { List: value.length === 0 ? {} : { items: value.map(wrap) } };
  }

  if (value.type === "Boolean") {
    return { Boolean: { boolval: value.boolval } };
  }

  return { [value.type]: toJson(value) };
}

function readChar(value: Value): string | undefined {
  if (typeof value === "number") {
    return value === 0 ? undefined : String.fromCharCode(value);
  }

  return NO_CHARS.has(value) ? undefined : value;
}
