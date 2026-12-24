import type { PluginResolvedTarget, TypeCheckContext } from "@ts-safeql/plugin-utils";
import { isQuotedString, isType, type ObjectField, readFieldType } from "./targets";

interface ZodSchemaWriterOptions {
  readonly namespace: string;
  readonly isMini: boolean;
  readonly getComparableString: TypeCheckContext["getComparableString"];
}

export class ZodSchemaWriter {
  constructor(private readonly options: ZodSchemaWriterOptions) {}

  write(target: PluginResolvedTarget): string {
    switch (target.kind) {
      case "type":
        return isQuotedString(target.value)
          ? this.writeCall("literal", target.value)
          : `${this.options.namespace}.${TS_TO_ZOD[target.value] ?? "any()"}`;
      case "literal":
        return this.isLiteralInferred(target)
          ? this.writeCall("literal", target.value)
          : this.write(target.base);
      case "array":
        return this.writeCall("array", this.write(target.value));
      case "object":
        return this.writeCall("object", this.writeShape(target.value));
      case "union":
        return this.writeUnion(target.value);
    }
  }

  wrap(schema: string, wrapper: "nullable" | "optional", isMini = false): string {
    return isMini || this.options.isMini
      ? this.writeCall(wrapper, schema)
      : `${schema}.${wrapper}()`;
  }

  writeField(field: ObjectField): string {
    const [name] = field;
    const key = /^[$A-Z_][0-9A-Z_$]*$/i.test(name) ? name : JSON.stringify(name);
    return `${key}: ${this.write(readFieldType(field))}`;
  }

  private writeShape(fields: readonly ObjectField[]): string {
    return `{ ${fields.map((field) => this.writeField(field)).join(", ")} }`;
  }

  private writeUnion(members: readonly PluginResolvedTarget[]): string {
    const isNullable = members.some((member) => isType(member, "null"));
    const isOptional = members.some((member) => isType(member, "undefined"));

    const present = members.filter((member) => {
      return !isType(member, "null") && !isType(member, "undefined");
    });

    const schema = present.length === 0 ? this.write(NULL) : this.writeChoice(present);
    const nullable = isNullable ? this.wrap(schema, "nullable") : schema;
    return isOptional ? this.wrap(nullable, "optional") : nullable;
  }

  private writeChoice(members: readonly PluginResolvedTarget[]): string {
    const strings = members.flatMap((member) => {
      return this.isStringValue(member) ? [member.value] : [];
    });

    if (strings.length > 1 && strings.length === members.length) {
      return this.writeCall("enum", `[${strings.join(", ")}]`);
    }

    const schemas = [...new Set(members.map((member) => this.write(member)))];
    return schemas.length === 1 ? schemas[0] : this.writeCall("union", `[${schemas.join(", ")}]`);
  }

  private isStringValue(target: PluginResolvedTarget): target is ValueTarget {
    return (
      (target.kind === "type" || (target.kind === "literal" && this.isLiteralInferred(target))) &&
      isQuotedString(target.value)
    );
  }

  private isLiteralInferred(literal: LiteralTarget): boolean {
    const { getComparableString } = this.options;
    return getComparableString(literal) !== getComparableString(literal.base);
  }

  private writeCall(name: string, args: string): string {
    return `${this.options.namespace}.${name}(${args})`;
  }
}

type LiteralTarget = Extract<PluginResolvedTarget, { kind: "literal" }>;
type ValueTarget = Extract<PluginResolvedTarget, { kind: "type" | "literal" }>;

const NULL: PluginResolvedTarget = { kind: "type", value: "null" };

const TS_TO_ZOD: Record<string, string> = {
  number: "number()",
  string: "string()",
  boolean: "boolean()",
  bigint: "bigint()",
  Date: "date()",
  any: "any()",
  unknown: "unknown()",
  null: "null()",
  undefined: "undefined()",
  never: "never()",
  void: "void()",
};
