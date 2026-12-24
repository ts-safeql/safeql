import { type PluginResolvedTarget, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import { isQuotedString, isType, type ObjectField, quoteString, readFieldType } from "./targets";

export class ZodSchemaReader {
  constructor(private readonly checker: ts.TypeChecker) {}

  accepts(schema: ts.Expression, actual: PluginResolvedTarget): boolean {
    const type = this.findAcceptedType(schema);
    return type === undefined || this.matches(type, actual);
  }

  acceptsField(schema: ts.Expression, field: ObjectField): boolean {
    const type = this.findAcceptedType(schema);
    return type === undefined || this.matchesField(type, field);
  }

  findNamespace(schema: ts.Expression): string | null {
    let root = schema;

    while (typescript.isCallExpression(root) || typescript.isPropertyAccessExpression(root)) {
      root = root.expression;
    }

    return typescript.isIdentifier(root) && this.isZodNamespace(root) ? root.text : null;
  }

  isZodNamespace(identifier: ts.Identifier): boolean {
    return this.checker.getTypeAtLocation(identifier).getProperty("ZodObject") !== undefined;
  }

  private findAcceptedType(schema: ts.Expression): ts.Type | undefined {
    const declaredType = this.checker.getTypeAtLocation(schema);
    const type = this.checker.getBaseConstraintOfType(declaredType) ?? declaredType;
    const input = this.findPropertyType(type, "_input");
    const isDeclaredByOutput = type.symbol?.name === "ZodType" && input && isUnknown(input);
    return isDeclaredByOutput ? this.findPropertyType(type, "_output") : input;
  }

  private findPropertyType(type: ts.Type, name: string): ts.Type | undefined {
    const property = type.getProperty(name);
    return property && this.checker.getTypeOfSymbol(property);
  }

  private matches(type: ts.Type, actual: PluginResolvedTarget): boolean {
    if (isUnknown(type) || isType(actual, "any")) {
      return true;
    }

    if (actual.kind === "union") {
      return actual.value.every((member) => this.matches(type, member));
    }

    if (isType(actual, "boolean")) {
      return BOOLEANS.every((value) => this.matches(type, value));
    }

    if (type.isUnion()) {
      return type.types.some((member) => this.matches(member, actual));
    }

    switch (actual.kind) {
      case "type": {
        const text = this.getText(type);
        return text === actual.value || (text === "string" && isQuotedString(actual.value));
      }
      case "literal":
        return this.getText(type) === actual.value || this.matches(type, actual.base);
      case "array":
        return this.matchesArray(type, actual.value);
      case "object":
        return this.matchesObject(type, actual.value);
    }
  }

  private matchesArray(type: ts.Type, element: PluginResolvedTarget): boolean {
    const elementType = this.checker.isArrayType(type) && type.getNumberIndexType();
    return elementType ? this.matches(elementType, element) : false;
  }

  private matchesObject(type: ts.Type, fields: readonly ObjectField[]): boolean {
    const names = new Set(fields.map(([name]) => name));

    return (
      type.getProperties().every((property) => names.has(property.name)) &&
      fields.every((field) => this.matchesField(type, field))
    );
  }

  private matchesField(type: ts.Type, field: ObjectField): boolean {
    const [name] = field;
    const fieldType = this.findPropertyType(type, name) ?? type.getStringIndexType();
    return fieldType !== undefined && this.matches(fieldType, readFieldType(field));
  }

  private getText(type: ts.Type): string {
    if (type.isStringLiteral()) {
      return quoteString(type.value);
    }

    if (type.isNumberLiteral()) {
      return String(type.value);
    }

    return this.checker.typeToString(type, undefined, typescript.TypeFormatFlags.NoTruncation);
  }
}

const BOOLEANS: readonly PluginResolvedTarget[] = [
  { kind: "type", value: "true" },
  { kind: "type", value: "false" },
];

function isUnknown(type: ts.Type): boolean {
  return (type.flags & (typescript.TypeFlags.Any | typescript.TypeFlags.Unknown)) !== 0;
}
