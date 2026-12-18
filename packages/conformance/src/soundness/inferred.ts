import type { Nullability, SqlType, TsType, UnitOutcome } from "@ts-safeql/engine";
import { shouldInferLiteral } from "../expected-lines.ts";
import { NO_PROOF, isNullType, listMembers, toSqlType } from "./rendered-types.ts";

export interface InferredColumn {
  readonly name: string;
  readonly nullability: Nullability;
  readonly type: SqlType;
  readonly rendered: TsType | null;
}

export function buildInferredColumns(outcome: UnitOutcome): InferredColumn[] {
  if (outcome.kind !== "ok") {
    return [];
  }

  const renderedColumns = outcome.rendered.output?.value ?? [];

  return (outcome.analysis.columns ?? []).map((column, index) => {
    const [, renderedType = null] = renderedColumns[index] ?? [];
    const rendered = renderedType === null ? null : toRendered(renderedType);

    const type =
      column.type.kind === "unknown" && renderedType !== null
        ? toSqlType(renderedType, column.type.oid)
        : column.type;

    return {
      name: column.name,
      nullability: resolveNullability(column.nullability, rendered),
      type,
      rendered,
    };
  });
}

export function hasNullMember(column: InferredColumn): boolean {
  return column.rendered !== null && listMembers(column.rendered).some(isNullType);
}

function resolveNullability(declared: Nullability, rendered: TsType | null): Nullability {
  if (declared.kind === "nullable") {
    return declared;
  }

  return rendered !== null && canBeNull(rendered) ? NO_PROOF : declared;
}

function canBeNull(target: TsType): boolean {
  switch (target.kind) {
    case "type":
      return ["null", "any", "unknown"].includes(target.value);
    case "union":
      return target.value.some(canBeNull);
    case "literal":
      return target.value === "null";
    case "array":
    case "object":
      return false;
  }
}

function toRendered(target: TsType): TsType {
  switch (target.kind) {
    case "type":
      return target;
    case "literal":
      return shouldInferLiteral(target.base) ? target : toRendered(target.base);
    case "union":
      return { kind: "union", value: target.value.map(toRendered) };
    case "array":
      return { kind: "array", value: toRendered(target.value), syntax: target.syntax };
    case "object":
      return {
        kind: "object",
        value: target.value.map(([key, value, optional]) => [key, toRendered(value), optional]),
      };
  }
}
