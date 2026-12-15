import type { ArrayElementPolicy, Oid } from "./types";

export type BuiltinCall = Readonly<{ location: number; id: Oid | null }>;

export type Proof = Readonly<
  | { kind: "literal" }
  | { kind: "catalog-not-null"; table: Oid; column: number }
  | { kind: "rule"; rule: string; builtins: readonly BuiltinCall[] }
  | {
      kind: "narrowed";
      rule: string;
      by: "where" | "join-on" | "case-when" | "filter" | "and-guard" | "outer-join";
      builtins: readonly BuiltinCall[];
    }
>;

type NullReason = Readonly<
  | { kind: "catalog-nullable" | "no-rule" }
  | { kind: "outer-join"; rangeEntry: string }
  | { kind: "rule"; rule: string }
  | { kind: "not-builtin"; name: string }
>;

export type Nullability = Readonly<
  | { kind: "nonnull"; proof: Proof }
  | { kind: "assumed"; policy: "array-elements" }
  | { kind: "nullable"; reason: NullReason }
>;

export const UNPROVEN: Nullability = { kind: "nullable", reason: { kind: "no-rule" } };

export function buildNullable(rule: string): Nullability {
  return { kind: "nullable", reason: { kind: "rule", rule } };
}

export function toElementNullability(policy: ArrayElementPolicy): Nullability {
  return policy === "assume-non-null" ? ASSUMED_ELEMENTS : UNPROVEN_ELEMENTS;
}

const ASSUMED_ELEMENTS: Nullability = { kind: "assumed", policy: "array-elements" };
const UNPROVEN_ELEMENTS = buildNullable("array-elements-can-be-null");
