import { quoteKey } from "./compare";
import { countOperands, type Field, type Type } from "./type-parser";

export function formatField(key: string, field: Field): string {
  return `${formatEntry(key, field)};`;
}

function formatEntry(key: string, field: Field): string {
  return `${formatKey(key, field.optional)}: ${formatType(field.type)}`;
}

export function formatKey(key: string, optional: boolean): string {
  return `${quoteKey(key)}${optional ? "?" : ""}`;
}

export function formatType(type: Type): string {
  if (typeof type === "string") {
    return formatLeaf(type);
  }

  switch (type.kind) {
    case "object": {
      const fields = [...type.fields].map(([key, field]) => formatEntry(key, field));
      return fields.length === 0 ? "{ }" : `{ ${fields.join("; ")} }`;
    }
    case "array":
      return `${formatOperand(type.element)}[]`;
    case "tuple":
      return `[${type.elements.map(formatType).join(", ")}]`;
    case "union":
      return type.members.map(formatOperand).join(" | ");
  }
}

export function formatOperand(type: Type): string {
  const text = formatType(type);
  return countOperands(text) === 1 ? text : `(${text})`;
}

function formatLeaf(text: string): string {
  if (!/^"(?:[^"\\]|\\.)*"$/.test(text)) {
    return text;
  }

  const content = text.slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'");
  return `'${content}'`;
}
