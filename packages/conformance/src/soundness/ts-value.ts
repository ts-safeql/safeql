import type { TsType } from "@ts-safeql/engine";
import { parseObject } from "../guards.ts";
import { NON_FINITE_NUMBERS } from "./json-leaf.ts";
import { parseLiteralValue } from "./rendered-types.ts";

type IsAdmittedOptions = { target: TsType; value: unknown; assumed?: boolean };

export function isAdmitted({ target, value, assumed = false }: IsAdmittedOptions): boolean {
  if (value === null || value === undefined) {
    return true;
  }

  switch (target.kind) {
    case "type":
    case "literal":
      return isAdmittedByName({ name: target.value, value, assumed });
    case "union":
      return target.value.some((member) => isAdmitted({ target: member, value, assumed }));
    case "array":
      return (
        Array.isArray(value) &&
        value.every((item: unknown) => {
          return (
            isAdmitted({ target: target.value, value: item, assumed }) ||
            (assumed && Array.isArray(item) && isAdmitted({ target, value: item, assumed }))
          );
        })
      );
    case "object": {
      const fields = parseObject(value);

      return (
        fields !== undefined &&
        target.value.every(([key, field]) => {
          return isAdmitted({ target: field, value: fields[key], assumed });
        })
      );
    }
  }
}

type IsAdmittedByNameOptions = { name: string; value: unknown; assumed: boolean };

function isAdmittedByName({ name, value, assumed }: IsAdmittedByNameOptions): boolean {
  const literal = parseLiteralValue(name);

  if (literal !== undefined) {
    return typeof value === typeof literal;
  }

  if (assumed && name === "number" && NON_FINITE_NUMBERS.some((text) => text === value)) {
    return true;
  }

  return NAMED.get(name)?.(value) ?? true;
}

const NAMED = new Map<string, (value: unknown) => boolean>([
  ["string", (value) => typeof value === "string"],
  ["number", (value) => typeof value === "number"],
  ["boolean", (value) => typeof value === "boolean"],
  ["bigint", (value) => typeof value === "bigint"],
  ["Date", (value) => value instanceof Date],
  ["Buffer", (value) => Buffer.isBuffer(value)],
  ["null", (value) => value === null],
  ["undefined", (value) => value === undefined],
]);
