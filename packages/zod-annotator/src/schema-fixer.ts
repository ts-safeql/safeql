import {
  type PluginResolvedTarget,
  type TypeCheckContext,
  typescript,
} from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import type { ZodSchemaReader } from "./schema-reader";
import type { ZodSchemaWriter } from "./schema-writer";
import { type ObjectField, readFieldType, removeNull } from "./targets";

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

    if (reader.accepts(schema, removeNull(actual))) {
      return canCallMethod(schema) ? `${schema.getText()}.nullable()` : null;
    }

    const shape = this.findShape(schema);

    if (shape !== null && actual.kind === "object") {
      return this.fixShape({ schema, shape, fields: actual.value });
    }

    return this.isPlain(schema) && !this.hasComment(schema) ? writer.write(actual) : null;
  }

  private fixShape({ schema, shape, fields }: FixShapeParams): string | null {
    const { reader, writer } = this.options;
    const values = readShape(shape);

    if (values === null) {
      return null;
    }

    const kept: Replacement[] = [];

    for (const [name, node] of values) {
      const field = fields.find(([column]) => column === name);

      if (field === undefined) {
        continue;
      }

      const text = this.fix(node, readFieldType(field));

      if (text === null) {
        return null;
      }

      kept.push({ node, text });
    }

    const missing = fields.filter((field) => {
      return !values.has(field[0]) && !reader.acceptsField(schema, field);
    });

    if (missing.length === 0 && kept.length === values.size) {
      return replaceNodes(schema, kept);
    }

    if (this.hasComment(shape)) {
      return null;
    }

    const written = [
      ...kept.map((value) => replaceNodes(value.node.parent, [value])),
      ...missing.map((field) => writer.writeField(field)),
    ];

    return replaceNodes(schema, [{ node: shape, text: `{ ${written.join(", ")} }` }]);
  }

  private findShape(schema: ts.Expression): ts.ObjectLiteralExpression | null {
    if (
      !typescript.isCallExpression(schema) ||
      !typescript.isPropertyAccessExpression(schema.expression)
    ) {
      return null;
    }

    const { name, expression } = schema.expression;

    if (SHAPE_KEEPING_METHODS.has(name.text)) {
      return this.findShape(expression);
    }

    const [shape] = schema.arguments;
    const isObject = OBJECT_NAMES.has(name.text) && this.isPlain(expression);
    return isObject && shape && typescript.isObjectLiteralExpression(shape) ? shape : null;
  }

  private isPlain(node: ts.Node): boolean {
    if (typescript.isIdentifier(node)) {
      return this.options.reader.isZodNamespace(node);
    }

    if (typescript.isPropertyAccessExpression(node)) {
      return PLAIN_NAMES.has(node.name.text) && this.isPlain(node.expression);
    }

    if (typescript.isCallExpression(node)) {
      return [node.expression, ...node.arguments].every((child) => this.isPlain(child));
    }

    if (typescript.isArrayLiteralExpression(node)) {
      return node.elements.every((element) => this.isPlain(element));
    }

    if (typescript.isObjectLiteralExpression(node)) {
      return node.properties.every((property) => this.isPlain(property));
    }

    if (typescript.isPropertyAssignment(node)) {
      return this.isPlain(node.initializer);
    }

    return typescript.isLiteralExpression(node) || isBoolean(node);
  }

  private hasComment(node: ts.Node): boolean {
    return this.options.sourceCode.getAllComments().some(({ range: [start, end] }) => {
      return start >= node.getStart() && end <= node.getEnd();
    });
  }
}

function readShape(shape: ts.ObjectLiteralExpression): Map<string, ts.Expression> | null {
  const values = new Map<string, ts.Expression>();

  for (const property of shape.properties) {
    if (
      !typescript.isPropertyAssignment(property) ||
      typescript.isComputedPropertyName(property.name)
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

function isBoolean(node: ts.Node): boolean {
  return (
    node.kind === typescript.SyntaxKind.TrueKeyword ||
    node.kind === typescript.SyntaxKind.FalseKeyword
  );
}

const OBJECT_NAMES = new Set(["object", "strictObject", "looseObject"]);

const SHAPE_KEEPING_METHODS = new Set([
  "strict",
  "strip",
  "passthrough",
  "loose",
  "readonly",
  "brand",
  "describe",
  "meta",
]);

const PLAIN_NAMES = new Set([
  ...OBJECT_NAMES,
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
  "literal",
  "enum",
  "array",
  "union",
  "nullable",
  "optional",
  "nullish",
]);
