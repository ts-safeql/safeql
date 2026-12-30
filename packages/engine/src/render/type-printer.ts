import { formatKey, formatType } from "./type-format";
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
    case "array": {
      const element = breakType(type.element, indent);
      const isUnion = typeof type.element !== "string" && type.element.kind === "union";
      return isUnion ? `(${element})[]` : `${element}[]`;
    }
    case "union":
      return type.members.map((member) => breakType(member, indent)).join(" | ");
    case "tuple":
      return line;
  }
}
