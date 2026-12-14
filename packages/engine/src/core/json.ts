import type { Oid } from "./types";
import type { Nullability } from "./rules";

export type JsonLeaf = "string" | "number" | "boolean";

export type JsonShape = Readonly<
  | { kind: "leaf"; leaf: JsonLeaf; from: Oid | null }
  | { kind: "literal"; value: string | number | boolean }
  | {
      kind: "object";
      fields: readonly Readonly<{
        key: string;
        shape: JsonShape;
        nullability: Nullability;
        optional?: boolean;
      }>[];
    }
  | { kind: "array"; element: JsonShape; elements: Nullability }
  | { kind: "record"; value: JsonShape }
  | { kind: "union"; members: readonly JsonShape[] }
  | { kind: "any" }
>;

export type JsonField = Extract<JsonShape, { kind: "object" }>["fields"][number];
