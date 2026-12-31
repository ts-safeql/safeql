import { formatElement, formatKey, formatType, groupOperand } from "./type-format";
import { parse, type Type } from "./type-parser";

const WIDEST_LINE = 60;

/** Writes a type for people to read, with one field per line when it is too long for one line. */
export function printType(text: string): string {
  const type = parse(text);
  return type === null || text.length <= WIDEST_LINE ? text : breakType(type, "");
}

function breakType(type: Type, indent: string): string {
  const line = formatType(type);

  if (typeof type === "string" || line.length <= WIDEST_LINE) {
    return line;
  }

  switch (type.kind) {
    case "object": {
      const fields = [...type.fields].map(([key, field]) => {
        const value = breakType(field.type, `${indent}  `);
        return `${indent}  ${formatKey(key, field.optional)}: ${value};`;
      });

      return ["{", ...fields, `${indent}}`].join("\n");
    }
    case "array":
      return `${groupOperand(breakType(type.element, indent))}[]`;
    case "union":
      return type.members.map((member) => groupOperand(breakType(member, indent))).join(" | ");
    case "tuple": {
      const elements = type.elements.map((element) => {
        return formatElement(element, breakType(element.type, indent));
      });

      return `[${elements.join(", ")}]`;
    }
  }
}
