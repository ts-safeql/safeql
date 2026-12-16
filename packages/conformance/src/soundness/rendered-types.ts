import type { JsonShape, Nullability, Oid, SqlType, TsType } from "@ts-safeql/engine";
import { getLeafShape } from "./json-leaf.ts";

type LiteralValue = string | number | boolean;

interface Split {
  readonly present: readonly TsType[];
  readonly nullability: Nullability;
}

export const NO_PROOF: Nullability = { kind: "nullable", reason: { kind: "no-rule" } };

export function toSqlType(target: TsType, oid: Oid | null): SqlType {
  if (oid !== null && JSON_OIDS.has(oid)) {
    const shape = toJsonShape(target);
    return { kind: "json", oid, shape: shape.kind === "any" ? null : shape, domain: null };
  }

  const { present } = split(target);

  if (present.length === 0 || present.some(isOpen)) {
    return { kind: "unknown", oid };
  }

  const labels = buildLabelUnion(present, oid);

  if (labels !== undefined) {
    return labels;
  }

  if (present.length > 1) {
    return { kind: "unknown", oid };
  }

  const [only] = present;
  return toSingleSqlType(only, oid);
}

const JSON_OIDS: ReadonlySet<Oid> = new Set([114, 3802]);

function toSingleSqlType(only: TsType, oid: Oid | null): SqlType {
  switch (only.kind) {
    case "array":
      return {
        kind: "array",
        oid: oid ?? 0,
        element: toSqlType(only.value, null),
        elements: split(only.value).nullability,
        domain: null,
      };
    case "object":
      return {
        kind: "record",
        oid,
        fields: only.value.map(([name, value]) => ({
          name,
          type: toSqlType(value, null),
          nullability: split(value).nullability,
        })),
      };
    default:
      return toScalarType(only, oid);
  }
}

function toJsonShape(target: TsType): JsonShape {
  const { present } = split(target);

  if (present.length === 0 || present.some(isOpen)) {
    return { kind: "any", from: null };
  }

  if (present.length > 1) {
    return { kind: "union", members: present.map(toJsonShape) };
  }

  const [only] = present;
  const literal = findLiteral(only);

  if (typeof literal === "string") {
    return { kind: "literal", value: literal, type: null };
  }

  return toSingleJsonShape(only);
}

function toSingleJsonShape(only: TsType): JsonShape {
  switch (only.kind) {
    case "type":
      return getLeafShape(only.base ?? only.type);
    case "literal":
      return toJsonShape(only.base);
    case "union":
      return toJsonShape(only);
    case "array":
      return {
        kind: "array",
        element: toJsonShape(only.value),
        elements: split(only.value).nullability,
        from: null,
      };
    case "object":
      return {
        kind: "object",
        fields: only.value.map(([key, value]) => ({
          key,
          shape: toJsonShape(value),
          nullability: split(value).nullability,
        })),
      };
  }
}

function split(target: TsType): Split {
  const members = listMembers(target);
  const present = members.filter((member) => !isNullType(member));
  const nullable = present.length < members.length || present.some(isOpen);
  return { present, nullability: nullable ? NO_PROOF : RENDERED_PROOF };
}

const RENDERED_PROOF: Nullability = {
  kind: "nonnull",
  proof: { kind: "rule", rule: "rendered-type-excludes-null", builtins: [] },
};

export function listMembers(target: TsType): TsType[] {
  return target.kind === "union" ? target.value.flatMap(listMembers) : [target];
}

export function isNullType(target: TsType): boolean {
  return target.kind === "type" && target.value === "null";
}

export function isOpen(target: TsType): boolean {
  return target.kind === "type" && ["any", "unknown"].includes(target.value);
}

function buildLabelUnion(present: readonly TsType[], oid: Oid | null): SqlType | undefined {
  const values = present.map(findLiteral);

  if (values.length === 0 || !values.every((value) => value !== undefined)) {
    return undefined;
  }

  const members = values.map((value) => buildLiteralSqlType(value, oid));
  const [only, ...others] = members;
  return others.length === 0 ? only : { kind: "union", members };
}

function findLiteral(target: TsType): LiteralValue | undefined {
  if (target.kind === "literal") {
    return parseLiteralValue(target.value);
  }

  if (target.kind === "type" && target.value.startsWith("'")) {
    return parseLiteralValue(target.value);
  }

  return undefined;
}

export function parseLiteralValue(text: string): LiteralValue | undefined {
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) {
    return parseLabel(text.slice(1, -1));
  }

  switch (text) {
    case "true":
      return true;
    case "false":
      return false;
    default:
      return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : undefined;
  }
}

function parseLabel(quoted: string): string {
  const json = quoted.replaceAll("\\'", "'").replaceAll('"', '\\"');
  return String(JSON.parse(`"${json}"`));
}

function buildLiteralSqlType(value: LiteralValue, oid: Oid | null): SqlType {
  return { kind: "literal", value, base: { kind: "unknown", oid } };
}

function toScalarType(target: TsType, oid: Oid | null): SqlType {
  if (target.kind !== "type" || isOpen(target)) {
    return { kind: "unknown", oid };
  }

  return { kind: "scalar", oid: oid ?? 0, name: target.base ?? target.type, domain: null };
}
