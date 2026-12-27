import type { FuncCall, Node, TypeName } from "@pgsql/types";
import { ast } from "./ast";
import type { CatalogBuiltinResolver } from "./builtins";
import {
  getColumnName,
  unwrapCast,
  type CheckCondition,
  type CheckConditionReader,
  type CheckedValue,
} from "./check-conditions";
import { ANY, BUILT, JSON_TYPES, NULL_SHAPE, buildUnion, type JsonShape } from "./json";

interface CheckedShapeResolverOptions {
  readonly conditions: CheckConditionReader;
  readonly builtins: CatalogBuiltinResolver;
}

type JsonValue =
  string | number | boolean | null | JsonValue[] | { readonly [key: string]: JsonValue };

type JsonObject = Readonly<Record<string, JsonValue>>;

export class CheckedShapeResolver {
  private readonly conditions: CheckConditionReader;
  private readonly builtins: CatalogBuiltinResolver;

  constructor({ conditions, builtins }: CheckedShapeResolverOptions) {
    this.conditions = conditions;
    this.builtins = builtins;
  }

  resolveShape(value: CheckedValue): JsonShape {
    const schemas = this.conditions.listConditions(value).flatMap((condition) => {
      return this.listSchemas(condition);
    });

    return findKnownShape(schemas.map(resolveSchemaShape));
  }

  private listSchemas({ node, column }: CheckCondition): readonly Node[] {
    const [key, body] = ast.getEntry(node);

    if (key === "BoolExpr" && body.boolop === "AND_EXPR") {
      return (body.args ?? []).flatMap((arg) => this.listSchemas({ node: arg, column }));
    }

    if (key === "BoolExpr" && body.boolop === "OR_EXPR") {
      const [arm, ...rest] = (body.args ?? []).filter((arg) => !isNullTest(arg, column));
      return rest.length === 0 ? this.listSchemas({ node: arm, column }) : [];
    }

    if (key !== "FuncCall" || !this.isSchemaMatch(body)) {
      return [];
    }

    const [schema, instance] = (body.args ?? []).map(unwrapJsonCast);
    return schema === undefined || getColumnName(instance) !== column ? [] : [schema];
  }

  private isSchemaMatch(call: FuncCall): boolean {
    const names = ast.listNames(call.funcname);
    const isNamed = MATCH_FUNCTIONS.has(names.at(-1) ?? "");
    return isNamed && this.builtins.findOnlyExtension(names) === "pg_jsonschema";
  }
}

class JsonSchemaReader {
  private readonly root: JsonObject | null;
  private readonly definitions = new Map<string, JsonShape>();

  constructor(root: JsonValue) {
    this.root = toObject(root);
  }

  buildShape(): JsonShape {
    const isDraft4 = /draft-04/.test(String(this.root?.$schema));
    return isDraft4 ? ANY : this.buildSchemaShape(this.root);
  }

  private buildSchemaShape(value: JsonValue | undefined): JsonShape {
    const schema = toObject(value);

    if (schema === null || (schema !== this.root && hasOwnRules(schema))) {
      return ANY;
    }

    if ("$ref" in schema) {
      return this.buildReferencedShape(String(schema.$ref));
    }

    return findKnownShape([
      "const" in schema ? buildValueShape(schema.const) : ANY,
      buildUnion(toList(schema.enum).map(buildValueShape)),
      this.buildTypedShape(schema),
      buildUnion(this.listMemberShapes(schema, "anyOf")),
      buildUnion(this.listMemberShapes(schema, "oneOf")),
      findKnownShape(this.listMemberShapes(schema, "allOf")),
    ]);
  }

  private buildReferencedShape(reference: string): JsonShape {
    const known = this.definitions.get(reference);

    if (known !== undefined) {
      return known;
    }

    this.definitions.set(reference, ANY);
    const shape = this.buildDefinitionShape(reference);
    this.definitions.set(reference, shape);
    return shape;
  }

  private buildDefinitionShape(reference: string): JsonShape {
    const [, keyword = "", name = ""] = LOCAL_DEFINITION.exec(reference) ?? [];
    const definition = toObject(this.root?.[keyword])?.[name];
    const shape = this.buildSchemaShape(definition);
    const isLarge = countParts(shape) > MAX_DEFINITION_PARTS;
    return isLarge ? new JsonSchemaReader(null).buildSchemaShape(definition) : shape;
  }

  private listMemberShapes(
    schema: JsonObject,
    keyword: "anyOf" | "oneOf" | "allOf",
  ): readonly JsonShape[] {
    const { type = null } = schema;
    const members = toList(schema[keyword]);
    return members.map((member) => this.buildSchemaShape({ type, ...toObject(member) }));
  }

  private buildTypedShape(schema: JsonObject): JsonShape {
    const types = Array.isArray(schema.type) ? toList(schema.type) : [schema.type];

    return buildUnion(
      types.map((type): JsonShape => {
        switch (type) {
          case "string":
          case "boolean":
          case "number":
            return { kind: "leaf", leaf: type };
          case "integer":
            return { kind: "leaf", leaf: "number" };
          case "null":
            return NULL_SHAPE;
          case "array":
            return this.buildArrayShape(schema);
          case "object":
            return this.buildObjectShape(schema);
          default:
            return ANY;
        }
      }),
    );
  }

  private buildArrayShape(schema: JsonObject): JsonShape {
    const element = "prefixItems" in schema ? ANY : this.buildSchemaShape(schema.items);
    return { kind: "array", element, elements: BUILT };
  }

  private buildObjectShape(schema: JsonObject): JsonShape {
    const properties = new Map(Object.entries(toObject(schema.properties) ?? {}));
    const required = toList(schema.required).filter((key) => typeof key === "string");
    const keys = [...new Set([...properties.keys(), ...required])];

    if (keys.length === 0) {
      return ANY;
    }

    const fields = keys.map((key) => ({
      key,
      shape: this.buildSchemaShape(properties.get(key)),
      nullability: BUILT,
      optional: !required.includes(key),
    }));

    const open = schema.additionalProperties !== false || "patternProperties" in schema;
    return { kind: "object", fields, open };
  }
}

const MATCH_FUNCTIONS = new Set(["json_matches_schema", "jsonb_matches_schema"]);
const MAX_DEFINITION_PARTS = 500;
const SCHEMA_SHAPES = new WeakMap<Node, JsonShape>();
const LOCAL_DEFINITION = /^#\/(\$defs|definitions)\/([^/~%]+)$/;

function isJsonCast(typeName: TypeName | undefined): boolean {
  return JSON_TYPES.has(ast.getBuiltinCastTarget(typeName) ?? "");
}

function unwrapJsonCast(node: Node): Node | undefined {
  return unwrapCast(node, isJsonCast);
}

function isNullTest(node: Node, column: string): boolean {
  const test = ast.unwrap(node, "NullTest");
  const isNull = test?.nulltesttype === "IS_NULL";
  return isNull && test.arg !== undefined && getColumnName(unwrapJsonCast(test.arg)) === column;
}

function resolveSchemaShape(schema: Node): JsonShape {
  const known = SCHEMA_SHAPES.get(schema);

  if (known !== undefined) {
    return known;
  }

  const text = ast.getStringConstant(schema);
  const shape = text === null ? ANY : new JsonSchemaReader(parseJson(text)).buildShape();
  SCHEMA_SHAPES.set(schema, shape);
  return shape;
}

function countParts(shape: JsonShape): number {
  switch (shape.kind) {
    case "array":
      return 1 + countParts(shape.element);
    case "object":
      return shape.fields.reduce((total, field) => total + countParts(field.shape), 1);
    case "union":
      return shape.members.reduce((total, member) => total + countParts(member), 1);
    default:
      return 1;
  }
}

function parseJson(text: string): JsonValue {
  return JSON.parse(text);
}

function toObject(value: JsonValue | undefined): JsonObject | null {
  return typeof value === "object" && !Array.isArray(value) ? value : null;
}

function toList(value: JsonValue | undefined): readonly JsonValue[] {
  return Array.isArray(value) ? value : [];
}

function hasOwnRules(schema: JsonObject): boolean {
  return "$id" in schema || "$schema" in schema;
}

function findKnownShape(shapes: readonly JsonShape[]): JsonShape {
  return shapes.find((shape) => shape.kind !== "any") ?? ANY;
}

function buildValueShape(value: JsonValue): JsonShape {
  switch (typeof value) {
    case "string":
    case "number":
    case "boolean":
      return { kind: "literal", value, type: null };
    default:
      return value === null ? NULL_SHAPE : ANY;
  }
}
