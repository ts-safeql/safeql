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

export type NullClass =
  | "never-null"
  | "all-args"
  | "first-arg"
  | "any-arg"
  | "maybe-null"
  | "empty-input-null"
  | "empty-or-all-null-input-null";

export const UNPROVEN: Nullability = { kind: "nullable", reason: { kind: "no-rule" } };

export function buildNonnull(rule: string): Nullability {
  return buildCitedNonnull(rule, []);
}

export function buildCitedNonnull(rule: string, builtins: readonly BuiltinCall[]): Nullability {
  return { kind: "nonnull", proof: { kind: "rule", rule, builtins } };
}

export function buildNullable(rule: string): Nullability {
  return { kind: "nullable", reason: { kind: "rule", rule } };
}

export type NarrowedBy = Extract<Proof, { kind: "narrowed" }>["by"];

const NARROWING_RULES = {
  where: "null-rejecting-condition-narrows",
  "join-on": "null-rejecting-condition-narrows",
  "case-when": "case-when-narrows",
  filter: "aggregate-filter-narrows",
  "and-guard": "is-not-null-guard-narrows-and",
  "outer-join": "outer-join-keeps-every-row",
};

export function buildNarrowed(by: NarrowedBy, builtins: readonly BuiltinCall[]): Nullability {
  return { kind: "nonnull", proof: { kind: "narrowed", rule: NARROWING_RULES[by], by, builtins } };
}

export function removeBuiltins(nullability: Nullability): Nullability {
  const { proof } = nullability.kind === "nonnull" ? nullability : { proof: null };

  if (proof === null || !("builtins" in proof)) {
    return nullability;
  }

  return { kind: "nonnull", proof: { ...proof, builtins: [] } };
}

export function toElementNullability(policy: ArrayElementPolicy): Nullability {
  return policy === "assume-non-null" ? ASSUMED_ELEMENTS : UNPROVEN_ELEMENTS;
}

const ASSUMED_ELEMENTS: Nullability = { kind: "assumed", policy: "array-elements" };
const UNPROVEN_ELEMENTS = buildNullable("array-elements-can-be-null");

function buildClassEntries(result: NullClass, ids: readonly string[]) {
  return ids.map((id) => [id, result] as const);
}

export const expressionClasses: ReadonlyMap<string, NullClass> = new Map([
  ...buildClassEntries("never-null", [
    "constant-never-null",
    "nonnull-parameter-never-null",
    "null-test-never-null",
    "boolean-test-never-null",
    "distinct-test-never-null",
    "exists-never-null",
    "array-subquery-never-null",
    "array-constructor-never-null",
    "row-constructor-never-null",
    "sql-value-function-never-null",
    "grouping-never-null",
    "json-constructor-never-null",
  ]),
  ...buildClassEntries("all-args", [
    "cast-nonnull-with-nonnull-input",
    "boolean-operator-nonnull-with-nonnull-args",
    "in-list-nonnull-with-nonnull-args",
    "pattern-match-nonnull-with-nonnull-args",
    "between-nonnull-with-nonnull-args",
    "any-all-array-nonnull-with-nonnull-args",
    "case-nonnull-with-nonnull-results",
    "collate-nonnull-with-nonnull-input",
    "json-serialize-nonnull-with-nonnull-input",
  ]),
  ...buildClassEntries("any-arg", [
    "coalesce-nonnull-with-any-nonnull-arg",
    "greatest-least-nonnull-with-any-nonnull-arg",
  ]),
]);

export function listBuiltins(nullability: Nullability): readonly BuiltinCall[] {
  const proof = nullability.kind === "nonnull" ? nullability.proof : null;
  return proof !== null && "builtins" in proof ? proof.builtins : [];
}
