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

    return findKnownShape(schemas.map((schema) => new JsonSchemaReader(schema).buildShape()));
  }

  private listSchemas({ node, column }: CheckCondition): readonly JsonValue[] {
    const [key, body] = ast.getEntry(node);

    if (key === "BoolExpr" && body.boolop === "AND_EXPR") {
      return (body.args ?? []).flatMap((arg) => this.listSchemas({ node: arg, column }));
    }

    if (key !== "FuncCall" || !this.isSchemaMatch(body)) {
      return [];
    }

    const [schema, instance] = (body.args ?? []).map(unwrapJsonCast);
    const text = ast.getStringConstant(schema);
    return text === null || getColumnName(instance) !== column ? [] : [parseJson(text)];
  }

  private isSchemaMatch(call: FuncCall): boolean {
    const names = ast.listNames(call.funcname);
    const isNamed = MATCH_FUNCTIONS.has(names.at(-1) ?? "");
    return isNamed && this.builtins.findOnlyExtension(names) === "pg_jsonschema";
  }
}

class JsonSchemaReader {
  private readonly root: JsonObject | null;

  constructor(root: JsonValue) {
    this.root = toObject(root);
  }

  buildShape(): JsonShape {
    const isDraft4 = /draft-04/.test(String(this.root?.$schema));
    return isDraft4 ? ANY : this.buildSchemaShape(this.root, []);
  }

  private buildSchemaShape(value: JsonValue | undefined, followed: readonly string[]): JsonShape {
    const schema = toObject(value);

    if (schema === null || (schema !== this.root && hasOwnRules(schema))) {
      return ANY;
    }

    if ("$ref" in schema) {
      return this.buildReferencedShape(String(schema.$ref), followed);
    }

    return findKnownShape([
      "const" in schema ? buildValueShape(schema.const) : ANY,
      buildUnion(toList(schema.enum).map(buildValueShape)),
      this.buildTypedShape(schema, followed),
      this.buildAlternatives(schema.anyOf, followed),
      this.buildAlternatives(schema.oneOf, followed),
    ]);
  }

  private buildReferencedShape(reference: string, followed: readonly string[]): JsonShape {
    const [, keyword = "", name = ""] = LOCAL_DEFINITION.exec(reference) ?? [];
    const definition = toObject(this.root?.[keyword])?.[name];
    const isRepeated = followed.includes(reference);
    return isRepeated ? ANY : this.buildSchemaShape(definition, [...followed, reference]);
  }

  private buildAlternatives(
    schemas: JsonValue | undefined,
    followed: readonly string[],
  ): JsonShape {
    return buildUnion(toList(schemas).map((schema) => this.buildSchemaShape(schema, followed)));
  }

  private buildTypedShape(schema: JsonObject, followed: readonly string[]): JsonShape {
    const types = Array.isArray(schema.type) ? toList(schema.type) : [schema.type];

    return buildUnion(
      types.map((type): JsonShape => {
        switch (type) {
          case "string":
          case "boolean":
          case "number":
            return { kind: "leaf", leaf: type, from: null };
          case "integer":
            return { kind: "leaf", leaf: "number", from: null };
          case "null":
            return NULL_SHAPE;
          case "array":
            return this.buildArrayShape(schema, followed);
          case "object":
            return this.buildObjectShape(schema, followed);
          default:
            return ANY;
        }
      }),
    );
  }

  private buildArrayShape(schema: JsonObject, followed: readonly string[]): JsonShape {
    const element = "prefixItems" in schema ? ANY : this.buildSchemaShape(schema.items, followed);
    return { kind: "array", element, elements: BUILT, from: null };
  }

  private buildObjectShape(schema: JsonObject, followed: readonly string[]): JsonShape {
    const properties = new Map(Object.entries(toObject(schema.properties) ?? {}));
    const required = toList(schema.required).filter((key) => typeof key === "string");
    const keys = [...new Set([...properties.keys(), ...required])];

    if (keys.length === 0) {
      return ANY;
    }

    const fields = keys.map((key) => ({
      key,
      shape: this.buildSchemaShape(properties.get(key), followed),
      nullability: BUILT,
      optional: !required.includes(key),
    }));

    return { kind: "object", fields };
  }
}

const MATCH_FUNCTIONS = new Set(["json_matches_schema", "jsonb_matches_schema"]);
const LOCAL_DEFINITION = /^#\/(\$defs|definitions)\/([^/~%]+)$/;

function isJsonCast(typeName: TypeName | undefined): boolean {
  return JSON_TYPES.has(ast.getBuiltinCastTarget(typeName) ?? "");
}

function unwrapJsonCast(node: Node): Node | undefined {
  return unwrapCast(node, isJsonCast);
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
