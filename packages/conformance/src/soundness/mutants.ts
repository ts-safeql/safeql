import type { JsonShape, SqlType, TsType } from "@ts-safeql/engine";
import type { InferredColumn } from "./inferred.ts";
import { isNullType, isOpen, listMembers, parseLiteralValue } from "./rendered-types.ts";

export const MUTATIONS = ["drop-null", "widen-to-string", "drop-array"] as const;

export type Mutation = (typeof MUTATIONS)[number];

export interface MutationTarget {
  readonly columns: readonly InferredColumn[];
  readonly expectedNeverNull: readonly string[];
}

export function buildMutantColumns(
  mutation: Mutation,
  target: MutationTarget,
): InferredColumn[] | undefined {
  const mutated = target.columns.map((column) => COLUMN_MUTATIONS[mutation](column, target));

  if (mutated.every((column) => column === undefined)) {
    return undefined;
  }

  return mutated.map((column, index) => column ?? target.columns[index]);
}

type ColumnMutation = (
  column: InferredColumn,
  target: MutationTarget,
) => InferredColumn | undefined;

const COLUMN_MUTATIONS = {
  "drop-null": toNonNullColumn,
  "widen-to-string": toStringColumn,
  "drop-array": toElementColumn,
} satisfies Record<Mutation, ColumnMutation>;

const MUTANT_NONNULL = {
  kind: "nonnull",
  proof: { kind: "rule", rule: "mutant", builtins: [] },
} as const;

const STRING: TsType = { kind: "type", value: "string", type: "text" };

const STRING_LEAF: JsonShape = { kind: "leaf", leaf: "string" };

function toNonNullColumn(
  column: InferredColumn,
  target: MutationTarget,
): InferredColumn | undefined {
  const members = listRenderedMembers(column);
  const present = members.filter((member) => !isNullType(member));

  if (present.length === members.length || present.length === 0) {
    return undefined;
  }

  if (target.expectedNeverNull.includes(column.name)) {
    return undefined;
  }

  return {
    ...column,
    type: mapJsonShape(column.type, removeJsonNull),
    nullability: MUTANT_NONNULL,
    rendered: toUnion(present),
  };
}

function toStringColumn(column: InferredColumn): InferredColumn | undefined {
  const members = listRenderedMembers(column);

  if (!members.some(isNumberOrBoolean)) {
    return undefined;
  }

  return {
    ...column,
    type: mapJsonShape(column.type, widenShape),
    rendered: toUnion(members.map((member) => (isNumberOrBoolean(member) ? STRING : member))),
  };
}

function toElementColumn(column: InferredColumn): InferredColumn | undefined {
  const members = listRenderedMembers(column);

  const unwrapped = members.flatMap((member) => {
    return member.kind === "array" ? listMembers(member.value) : [member];
  });

  if (!members.some((member) => member.kind === "array") || unwrapped.some(isOpen)) {
    return undefined;
  }

  return {
    ...column,
    type:
      column.type.kind === "array" ? column.type.element : mapJsonShape(column.type, unwrapShape),
    rendered: toUnion(unwrapped),
  };
}

function listRenderedMembers(column: InferredColumn): TsType[] {
  return column.rendered === null ? [] : listMembers(column.rendered);
}

function isNumberOrBoolean(member: TsType): boolean {
  switch (member.kind) {
    case "type":
    case "literal":
      return isNumberOrBooleanName(member.value);
    case "union":
    case "array":
    case "object":
      return false;
  }
}

function isNumberOrBooleanName(name: string): boolean {
  const literal = parseLiteralValue(name);

  if (literal !== undefined) {
    return typeof literal !== "string";
  }

  return ["number", "boolean"].includes(name);
}

function toUnion(members: readonly TsType[]): TsType {
  const [only, ...others] = members;
  return others.length === 0 ? only : { kind: "union", value: members };
}

function mapJsonShape(type: SqlType, mutate: (shape: JsonShape) => JsonShape): SqlType {
  if (type.kind !== "json" || type.shape === null) {
    return type;
  }

  return { ...type, shape: mutate(type.shape) };
}

function removeJsonNull(shape: JsonShape): JsonShape {
  return shape.kind === "union"
    ? { kind: "union", members: shape.members.filter((member) => member.kind !== "null") }
    : shape;
}

function widenShape(shape: JsonShape): JsonShape {
  switch (shape.kind) {
    case "leaf":
      return shape.leaf === "string" ? shape : STRING_LEAF;
    case "literal":
      return typeof shape.value === "string" ? shape : STRING_LEAF;
    case "union":
      return { kind: "union", members: shape.members.map(widenShape) };
    case "object":
    case "array":
    case "record":
    case "null":
    case "missing":
    case "any":
      return shape;
  }
}

function unwrapShape(shape: JsonShape): JsonShape {
  switch (shape.kind) {
    case "array":
      return shape.element;
    case "union":
      return { kind: "union", members: shape.members.map(unwrapShape) };
    case "leaf":
    case "literal":
    case "object":
    case "record":
    case "null":
    case "missing":
    case "any":
      return shape;
  }
}
