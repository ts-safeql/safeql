import type { JsonShape, Nullability, SqlType, TsType } from "@ts-safeql/engine";
import { formatTsType } from "../expected-lines.ts";
import { parseObject } from "../guards.ts";
import type { InferredColumn } from "./inferred.ts";
import { NON_FINITE_NUMBERS } from "./json-leaf.ts";
import { hasNullElement, parseTextArray } from "./text-array.ts";
import { isAdmitted } from "./ts-value.ts";

export type CheckId =
  "nullability" | "array-element" | "json-shape" | "label" | "decoded" | "assumed";

interface Finding {
  readonly check: CheckId;
  readonly column: string;
  readonly message: string;
}

export interface Cell {
  readonly text: string | null;
  readonly decoded: unknown;
  readonly delimiter: string;
}

type CheckCellOptions = { column: InferredColumn; cell: Cell };

export function checkCell({ column, cell }: CheckCellOptions): Finding[] {
  const verdicts =
    cell.text === null
      ? checkNull({
          nullability: column.nullability,
          failing: "nullability",
          message: "is NULL, but its type excludes null",
        })
      : [
          ...checkValue({ column, text: cell.text, delimiter: cell.delimiter }),
          ...checkDecoded(column.rendered, cell.decoded),
        ];

  return verdicts.map((verdict) => ({ ...verdict, column: column.name }));
}

export const FAILING_CHECKS: readonly CheckId[] = [
  "nullability",
  "array-element",
  "json-shape",
  "label",
  "decoded",
];

type Verdict = { readonly check: CheckId; readonly message: string };

type CheckNullOptions = { nullability: Nullability; failing: CheckId; message: string };

function checkNull({ nullability, failing, message }: CheckNullOptions): Verdict[] {
  switch (nullability.kind) {
    case "nonnull":
      return [{ check: failing, message }];
    case "assumed":
      return [{ check: "assumed", message: `${message} (assumed)` }];
    case "nullable":
      return [];
  }
}

type CheckValueOptions = { column: InferredColumn; text: string; delimiter: string };

function checkValue({ column, text, delimiter }: CheckValueOptions): Verdict[] {
  const { type } = column;

  if (type.kind === "array" && hasNullElement(parseTextArray(text, delimiter))) {
    return checkNull({
      nullability: getInnermostElements(type),
      failing: "array-element",
      message: "has a NULL array element, but its type excludes null elements",
    });
  }

  if (type.kind === "json" && type.shape !== null) {
    return checkJsonText({ shape: type.shape, text, nullability: column.nullability });
  }

  const labels = collectLabels(type);

  if (labels !== undefined && !labels.includes(text)) {
    return [
      {
        check: "label",
        message: `is ${formatValue(text)}, which is not one of its labels ${formatValue(labels)}`,
      },
    ];
  }

  return [];
}

function getInnermostElements(type: Extract<SqlType, { kind: "array" }>): Nullability {
  return type.element.kind === "array" ? getInnermostElements(type.element) : type.elements;
}

type CheckJsonTextOptions = { shape: JsonShape; text: string; nullability: Nullability };

function checkJsonText({ shape, text, nullability }: CheckJsonTextOptions): Verdict[] {
  const parsed = parseJson(text);

  if (parsed === undefined) {
    return [];
  }

  if (parsed.value === null && !canBeJsonNull(shape)) {
    return checkNull({
      nullability,
      failing: "json-shape",
      message: "is a JSON null, but its type excludes null",
    });
  }

  return checkJson({ shape, json: parsed.value, path: "" });
}

function parseJson(text: string): { readonly value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

type CheckJsonOptions = { shape: JsonShape; json: unknown; path: string };

function checkJson({ shape, json, path }: CheckJsonOptions): Verdict[] {
  switch (shape.kind) {
    case "any":
      return [];
    case "leaf":
      return checkLeaf({ shape, json, path });
    case "null":
    case "missing":
      return json === null ? [] : buildMistypedVerdict({ json, path, typed: "null" });
    case "literal":
      return json === shape.value
        ? []
        : buildMistypedVerdict({ json, path, typed: formatValue(shape.value) });
    case "object":
      return checkObject({ shape, json, path });
    case "array":
      return checkArray({ shape, json, path });
    case "record": {
      const fields = parseObject(json);

      return fields
        ? Object.entries(fields).flatMap(([key, value]) => {
            return value === null
              ? []
              : checkJson({ shape: shape.value, json: value, path: `${path}.${key}` });
          })
        : buildMistypedVerdict({ json, path, typed: "an object" });
    }
    case "union": {
      const each = shape.members.map((member) => checkJson({ shape: member, json, path }));
      const passing = each.find((verdicts) => !verdicts.some((v) => v.check !== "assumed"));
      const [first] = each;
      return passing ?? first ?? [];
    }
  }
}

function canBeJsonNull(shape: JsonShape): boolean {
  switch (shape.kind) {
    case "any":
    case "null":
      return true;
    case "union":
      return shape.members.some(canBeJsonNull);
    default:
      return false;
  }
}

type CheckLeafOptions = {
  shape: Extract<JsonShape, { kind: "leaf" }>;
  json: unknown;
  path: string;
};

function checkLeaf({ shape, json, path }: CheckLeafOptions): Verdict[] {
  if (typeof json === shape.leaf) {
    return [];
  }

  if (shape.leaf === "number" && typeof json === "string" && NON_FINITE_NUMBERS.includes(json)) {
    return [
      {
        check: "assumed",
        message: `has ${formatValue(json)} at ${formatPath(path)}, where its type says number (assumed)`,
      },
    ];
  }

  return buildMistypedVerdict({ json, path, typed: shape.leaf });
}

type CheckObjectOptions = {
  shape: Extract<JsonShape, { kind: "object" }>;
  json: unknown;
  path: string;
};

function checkObject({ shape, json, path }: CheckObjectOptions): Verdict[] {
  const fields = parseObject(json);

  if (fields === undefined) {
    return buildMistypedVerdict({ json, path, typed: "an object" });
  }

  return shape.fields.flatMap((field) => {
    const fieldPath = `${path}.${field.key}`;

    if (!(field.key in fields)) {
      return field.optional === true
        ? []
        : [{ check: "json-shape", message: `lacks the key ${fieldPath}` }];
    }

    const value = fields[field.key];

    if (value === null && !canBeJsonNull(field.shape)) {
      return checkNull({
        nullability: field.nullability,
        failing: "json-shape",
        message: `has null at ${fieldPath}, where its type excludes null`,
      });
    }

    return checkJson({ shape: field.shape, json: value, path: fieldPath });
  });
}

type CheckArrayOptions = {
  shape: Extract<JsonShape, { kind: "array" }>;
  json: unknown;
  path: string;
};

function checkArray({ shape, json, path }: CheckArrayOptions): Verdict[] {
  if (!Array.isArray(json)) {
    return buildMistypedVerdict({ json, path, typed: "an array" });
  }

  return json.flatMap((item: unknown, index) => {
    const itemPath = `${path}[${index}]`;

    if (item === null && !canBeJsonNull(shape.element)) {
      return checkNull({
        nullability: shape.elements,
        failing: "json-shape",
        message: `has a null element at ${itemPath}, where its type excludes null`,
      });
    }

    return checkJson({ shape: shape.element, json: item, path: itemPath });
  });
}

type BuildMistypedVerdictOptions = { json: unknown; path: string; typed: string };

function buildMistypedVerdict({ json, path, typed }: BuildMistypedVerdictOptions): Verdict[] {
  return [
    {
      check: "json-shape",
      message: `has ${formatValue(json)} at ${formatPath(path)}, where its type says ${typed}`,
    },
  ];
}

function collectLabels(type: SqlType): string[] | undefined {
  switch (type.kind) {
    case "enum":
      return type.labels.length === 0 ? undefined : [...type.labels];
    case "literal":
      return [formatLabel(type.value)];
    case "union": {
      const labels: string[] = [];

      for (const member of type.members) {
        const memberLabels = collectLabels(member);

        if (memberLabels === undefined) {
          return undefined;
        }

        labels.push(...memberLabels);
      }

      return labels;
    }
    default:
      return undefined;
  }
}

function formatLabel(value: string | number | boolean): string {
  if (typeof value === "boolean") {
    return value ? "t" : "f";
  }

  return String(value);
}

function checkDecoded(rendered: TsType | null, decoded: unknown): Verdict[] {
  if (rendered === null || isAdmitted({ target: rendered, value: decoded })) {
    return [];
  }

  const typed = formatTsType(rendered);
  const message = `decodes to ${formatValue(decoded)}, where its type says ${typed}`;

  if (isAdmitted({ target: rendered, value: decoded, assumed: true })) {
    return [{ check: "assumed", message: `${message} (assumed)` }];
  }

  return [{ check: "decoded", message }];
}

function formatPath(path: string): string {
  return path === "" ? "the top" : path;
}

const SHOWN_LENGTH = 200;

function formatValue(value: unknown): string {
  const text =
    JSON.stringify(value, (_key, item: unknown) => {
      return typeof item === "bigint" ? `${item}n` : item;
    }) ?? String(value);

  return text.length > SHOWN_LENGTH ? `${text.slice(0, SHOWN_LENGTH)}...` : text;
}
