import {
  type PluginResolvedTarget,
  type TypeCheckContext,
  typescript,
} from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import type { ZodSchemaReader } from "./schema-reader";
import type { ZodSchemaWriter } from "./schema-writer";
import { isType, listMembers, type ObjectField, readFieldType, removeType } from "./targets";

interface ZodSchemaFixerOptions {
  readonly reader: ZodSchemaReader;
  readonly writer: ZodSchemaWriter;
  readonly sourceCode: TypeCheckContext["sourceCode"];
}

interface FixShapeParams {
  readonly schema: ts.Expression;
  readonly shape: ts.ObjectLiteralExpression;
  readonly fields: readonly ObjectField[];
}

interface FixPart {
  readonly schema: ts.Expression;
  readonly actual: PluginResolvedTarget;
}

interface Replacement {
  readonly node: ts.Node;
  readonly text: string;
}

export class ZodSchemaFixer {
  constructor(private readonly options: ZodSchemaFixerOptions) {}

  fix(schema: ts.Expression, actual: PluginResolvedTarget): string | null {
    const { reader, writer } = this.options;

    if (reader.accepts(schema, actual)) {
      return schema.getText();
    }

    const lacking = EMPTY_TYPES.find(({ type }) => {
      return (
        listMembers(actual).some((member) => isType(member, type.value)) &&
        !reader.accepts(schema, type)
      );
    });

    if (lacking !== undefined) {
      const text = this.fix(schema, removeType(actual, lacking.type.value));
      const isMini = reader.isMini(reader.getType(schema));

      return text !== null && canCallMethod(schema)
        ? writer.wrap(text, lacking.wrapper, isMini)
        : null;
    }

    const present = EMPTY_TYPES.reduce(
      (target, { type }) => removeType(target, type.value),
      actual,
    );
    const inner = this.findInnerPart(schema, present);

    if (inner !== null) {
      const text = this.fix(inner.schema, inner.actual);
      return text === null ? null : replaceNodes(schema, [{ node: inner.schema, text }]);
    }

    const shape = this.findShape(schema);

    if (shape !== null && present.kind === "object") {
      const text = this.fixShape({ schema, shape, fields: present.value });
      return text === null ? null : replaceNodes(schema, [{ node: shape, text }]);
    }

    return this.canRewrite(schema) ? writer.write(actual) : null;
  }

  private fixShape({ schema, shape, fields }: FixShapeParams): string | null {
    const { reader, writer } = this.options;
    const values = readShape(shape);

    if (values === null) {
      return null;
    }

    const columns = new Map(fields.map((field) => [field[0], readFieldType(field)]));
    const extra = [...values].filter(([name]) => !columns.has(name));

    const missing = fields.filter((field) => {
      return !values.has(field[0]) && !reader.acceptsField(schema, field);
    });

    const isSameFields = extra.length === 0 && missing.length === 0;
    const canChangeFields =
      !this.hasComment(shape) && extra.every(([, value]) => this.canRewrite(value));

    if (!isSameFields && !canChangeFields) {
      return null;
    }

    const kept: ts.Expression[] = [];
    const wrong: Replacement[] = [];

    for (const [name, node] of values) {
      const column = columns.get(name);

      if (column === undefined) {
        continue;
      }

      kept.push(node);

      if (!reader.accepts(node, column)) {
        const text = this.fix(node, column);

        if (text === null) {
          return null;
        }

        wrong.push({ node, text });
      }
    }

    if (isSameFields) {
      return replaceNodes(shape, wrong);
    }

    const written = [
      ...kept.map((value) => {
        const replacements = wrong.filter(({ node }) => node === value);
        return replaceNodes(value.parent, replacements);
      }),
      ...missing.map((field) => writer.writeField(field)),
    ];

    return `{ ${written.join(", ")} }`;
  }

  private findInnerPart(schema: ts.Expression, actual: PluginResolvedTarget): FixPart | null {
    const call = readMethodCall(schema);

    if (call === null) {
      return null;
    }

    const { name, target, args } = call;
    const inner = this.isZodNamespace(target) ? args[0] : target;

    if (inner === undefined) {
      return null;
    }

    if (name === "array") {
      return actual.kind === "array" ? { schema: inner, actual: actual.value } : null;
    }

    const keepsType =
      TYPE_KEEPING_METHODS.has(name) || (OBJECT_METHODS.has(name) && actual.kind === "object");

    return keepsType ? { schema: inner, actual } : null;
  }

  private findShape(schema: ts.Expression): ts.ObjectLiteralExpression | null {
    const call = readMethodCall(schema);

    if (call === null || !OBJECT_NAMES.has(call.name) || !this.isZodNamespace(call.target)) {
      return null;
    }

    const [shape] = call.args;
    return shape && typescript.isObjectLiteralExpression(shape) ? shape : null;
  }

  private canRewrite(schema: ts.Expression): boolean {
    return this.isPlain(schema) && !this.hasComment(schema);
  }

  private isPlain(node: ts.Node): boolean {
    if (typescript.isArrayLiteralExpression(node)) {
      return node.elements.every((element) => this.isPlain(element));
    }

    if (typescript.isObjectLiteralExpression(node)) {
      return node.properties.every((property) => {
        return typescript.isPropertyAssignment(property) && this.isPlain(property.initializer);
      });
    }

    const call = readMethodCall(node);

    if (call === null) {
      return false;
    }

    const { name, target, args } = call;

    if (VALUE_NAMES.has(name)) {
      return this.isZodNamespace(target) && args.length === 1 && args.every(isValue);
    }

    return (
      PLAIN_NAMES.has(name) &&
      (this.isZodNamespace(target) || this.isPlain(target)) &&
      args.every((arg) => this.isPlain(arg))
    );
  }

  private isZodNamespace(node: ts.Expression): boolean {
    return typescript.isIdentifier(node) && this.options.reader.isZodNamespace(node);
  }

  private hasComment(node: ts.Node): boolean {
    return this.options.sourceCode.getAllComments().some(({ range: [start, end] }) => {
      return start >= node.getStart() && end <= node.getEnd();
    });
  }
}

interface MethodCall {
  readonly name: string;
  readonly target: ts.Expression;
  readonly args: readonly ts.Expression[];
}

function readMethodCall(node: ts.Node): MethodCall | null {
  if (
    !typescript.isCallExpression(node) ||
    !typescript.isPropertyAccessExpression(node.expression)
  ) {
    return null;
  }

  const { name, expression } = node.expression;
  return { name: name.text, target: expression, args: node.arguments };
}

function readShape(shape: ts.ObjectLiteralExpression): Map<string, ts.Expression> | null {
  const values = new Map<string, ts.Expression>();

  for (const property of shape.properties) {
    if (
      !typescript.isPropertyAssignment(property) ||
      typescript.isComputedPropertyName(property.name) ||
      values.has(property.name.text)
    ) {
      return null;
    }

    values.set(property.name.text, property.initializer);
  }

  return values;
}

function replaceNodes(within: ts.Node, replacements: readonly Replacement[]): string {
  const start = within.getStart();

  return replacements.reduceRight((text, { node, text: replacement }) => {
    return text.slice(0, node.getStart() - start) + replacement + text.slice(node.getEnd() - start);
  }, within.getText());
}

function canCallMethod(node: ts.Expression): boolean {
  return (
    typescript.isCallExpression(node) ||
    typescript.isIdentifier(node) ||
    typescript.isPropertyAccessExpression(node)
  );
}

function isValue(node: ts.Node): boolean {
  return (
    !typescript.isIdentifier(node) && !typescript.forEachChild(node, (child) => !isValue(child))
  );
}

const EMPTY_TYPES = [
  { type: { kind: "type", value: "undefined" }, wrapper: "optional" },
  { type: { kind: "type", value: "null" }, wrapper: "nullable" },
] as const;

const OBJECT_NAMES = new Set(["object", "strictObject", "looseObject"]);
const OBJECT_METHODS = new Set(["strict", "strip", "passthrough", "loose"]);

const TYPE_KEEPING_METHODS = new Set([
  "nullable",
  "optional",
  "nullish",
  "readonly",
  "brand",
  "describe",
  "meta",
]);

const VALUE_NAMES = new Set(["literal", "enum"]);

const PLAIN_NAMES = new Set([
  "string",
  "number",
  "boolean",
  "bigint",
  "date",
  "any",
  "unknown",
  "null",
  "undefined",
  "never",
  "array",
  "object",
  "union",
  "nullable",
  "optional",
  "nullish",
]);
