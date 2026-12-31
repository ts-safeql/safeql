import { quoteKey } from "./compare";
import { countOperands, type Field, type TupleElement, type Type } from "./type-parser";

export function formatField(key: string, field: Field): string {
  return `${formatEntry(key, field)};`;
}

function formatEntry(key: string, field: Field): string {
  return `${formatKey(key, field.optional)}: ${formatType(field.type)}`;
}

export function formatKey(key: string, optional: boolean): string {
  const name = quoteKey(key).replaceAll("\n", "\\n").replaceAll("\r", "\\r");
  return `${name}${optional ? "?" : ""}`;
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
    case "tuple": {
      const elements = type.elements.map((element) => {
        return formatElement(element, formatType(element.type));
      });

      return `[${elements.join(", ")}]`;
    }
    case "union":
      return type.members.map(formatOperand).join(" | ");
  }
}

export function formatElement({ name }: TupleElement, type: string): string {
  return name === null ? type : `${name}: ${type}`;
}

export function formatOperand(type: Type): string {
  return groupOperand(formatType(type));
}

export function groupOperand(text: string): string {
  return countOperands(text) === 1 ? text : `(${text})`;
}

function formatLeaf(text: string): string {
  if (!/^"(?:[^"\\]|\\.)*"$/.test(text)) {
    return text;
  }

  const content = text.slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'");
  return `'${content}'`;
}
