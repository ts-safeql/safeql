import {
  isAssignableTo,
  type PluginResolvedTarget,
  type TypeCheckContext,
  type TypeCheckReport,
  typescript,
} from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";

export interface ZodAnnotatorOptions {
  /**
   * Position of the Zod schema argument in the tagged call expression.
   * For `sql(mySchema)\`...\`` this is `0` (the default).
   * For `sql(conn, mySchema)\`...\`` this would be `1`.
   */
  schemaArgIndex?: number;
}

/**
 * Creates a {@link TypeCheckContext.typeCheck} callback that compares a Zod
 * schema's inferred type against the DB-resolved query output. When they
 * diverge, it returns an auto-fix that rewrites the schema argument.
 *
 * @param options - Optional configuration for schema argument position.
 * @returns A `typeCheck` callback to use in a {@link TargetMatch}.
 *
 * @example
 * ```ts
 * import { createZodAnnotator } from "@ts-safeql/zod-annotator";
 *
 * export default definePlugin({
 *   name: "my-plugin",
 *   package: "safeql-plugin-my-plugin",
 *   setup() {
 *     return {
 *       onTarget({ node }) {
 *         if (isMyTag(node)) {
 *           return { typeCheck: createZodAnnotator() };
 *         }
 *       },
 *     };
 *   },
 * });
 * ```
 */
export function createZodAnnotator(
  options?: ZodAnnotatorOptions,
): (ctx: TypeCheckContext) => TypeCheckReport | undefined {
  const schemaArgIndex = options?.schemaArgIndex ?? 0;

  return (ctx) => {
    const { node, output, sourceCode } = ctx;
    const program = ctx.unstable_typescript;

    if (node.tag.type !== "CallExpression" || program === null) {
      return undefined;
    }

    const schemaNode = findSchemaNode(program.tsNode, schemaArgIndex);

    if (schemaNode === undefined) {
      return undefined;
    }

    const expected = new ZodSchemaTypeReader(program.checker, schemaNode).read();
    if (!expected) return undefined;

    if (isAssignableTo(output, expected)) return undefined;

    const zodStr = buildZodSchema(output);
    const calleeText = sourceCode.getText(node.tag.callee);

    const args = node.tag.arguments.map((arg, i) =>
      i === schemaArgIndex ? zodStr : sourceCode.getText(arg),
    );

    return {
      message: `Zod schema does not match query result.\n\tExpected: ${zodStr}`,
      node: node.tag,
      fix: { node: node.tag, text: `${calleeText}(${args.join(", ")})` },
    };
  };
}

function findSchemaNode(tagged: ts.Node, schemaArgIndex: number): ts.Expression | undefined {
  if (!typescript.isTaggedTemplateExpression(tagged)) {
    return undefined;
  }

  const tag = unwrapParentheses(tagged.tag);

  if (!typescript.isCallExpression(tag)) {
    return undefined;
  }

  const schemaArg = tag.arguments[schemaArgIndex];
  return schemaArg && !typescript.isSpreadElement(schemaArg) ? schemaArg : undefined;
}

function unwrapParentheses(node: ts.Expression): ts.Expression {
  return typescript.isParenthesizedExpression(node) ? unwrapParentheses(node.expression) : node;
}

class ZodSchemaTypeReader {
  constructor(
    private readonly checker: ts.TypeChecker,
    private readonly schemaNode: ts.Expression,
  ) {}

  read(): PluginResolvedTarget | undefined {
    const schemaType = this.checker.getTypeAtLocation(this.schemaNode);
    const outputProp = schemaType.getProperty("_output") ?? schemaType.getProperty("_type");

    if (!outputProp) {
      return undefined;
    }

    const inferredType = this.checker.getTypeOfSymbolAtLocation(outputProp, this.schemaNode);
    return this.toTarget(inferredType);
  }

  private toTarget(type: ts.Type): PluginResolvedTarget {
    if (type.flags & typescript.TypeFlags.String) {
      return { kind: "type", value: "string" };
    }

    if (type.flags & typescript.TypeFlags.Number) {
      return { kind: "type", value: "number" };
    }

    if (type.flags & typescript.TypeFlags.Boolean) {
      return { kind: "type", value: "boolean" };
    }

    if (type.flags & typescript.TypeFlags.BigInt) {
      return { kind: "type", value: "bigint" };
    }

    if (type.flags & typescript.TypeFlags.Null) {
      return { kind: "type", value: "null" };
    }

    if (type.flags & typescript.TypeFlags.Undefined) {
      return { kind: "type", value: "undefined" };
    }

    if (type.flags & typescript.TypeFlags.Any) {
      return { kind: "type", value: "any" };
    }

    if (type.flags & typescript.TypeFlags.Unknown) {
      return { kind: "type", value: "unknown" };
    }

    if (type.isStringLiteral()) {
      return { kind: "literal", value: `"${type.value}"`, base: { kind: "type", value: "string" } };
    }

    if (type.isNumberLiteral()) {
      return {
        kind: "literal",
        value: String(type.value),
        base: { kind: "type", value: "number" },
      };
    }

    if (type.isUnion()) {
      return {
        kind: "union",
        value: type.types.map((t) => this.toTarget(t)),
      };
    }

    if (type.flags & typescript.TypeFlags.Object) {
      if (isTypeReference(type) && type.target?.symbol?.name === "Array") {
        const [elementType] = this.checker.getTypeArguments(type);

        if (elementType) {
          return { kind: "array", value: this.toTarget(elementType) };
        }
      }

      if (type.symbol?.name === "Date") {
        return { kind: "type", value: "Date" };
      }

      const properties = type.getProperties();

      if (properties.length > 0) {
        return {
          kind: "object",
          value: properties.map((prop): [string, PluginResolvedTarget] => {
            const propType = this.checker.getTypeOfSymbolAtLocation(prop, this.schemaNode);
            return [prop.name, this.toTarget(propType)];
          }),
        };
      }
    }

    const typeString = this.checker.typeToString(
      type,
      undefined,
      typescript.TypeFormatFlags.NoTruncation,
    );

    return { kind: "type", value: typeString };
  }
}

function isTypeReference(type: ts.Type): type is ts.TypeReference {
  return (
    (type.flags & typescript.TypeFlags.Object) !== 0 &&
    ((type as ts.ObjectType).objectFlags & typescript.ObjectFlags.Reference) !== 0
  );
}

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

function buildZodSchema(target: PluginResolvedTarget): string {
  switch (target.kind) {
    case "type":
      return `z.${TS_TO_ZOD[target.value] ?? "any()"}`;

    case "literal":
      return `z.literal(${target.value})`;

    case "array":
      return `z.array(${buildZodSchema(target.value)})`;

    case "object": {
      const props = target.value
        .map(([key, value]) => {
          const prop = /^[$A-Z_][0-9A-Z_$]*$/i.test(key) ? key : JSON.stringify(key);
          return `${prop}: ${buildZodSchema(value)}`;
        })
        .join(", ");

      return `z.object({ ${props} })`;
    }

    case "union": {
      const nonNull = target.value.filter((x) => !(x.kind === "type" && x.value === "null"));
      const [onlyNonNull] = nonNull;

      if (nonNull.length === 1 && nonNull.length !== target.value.length) {
        return `${buildZodSchema(onlyNonNull)}.nullable()`;
      }

      return `z.union([${target.value.map(buildZodSchema).join(", ")}])`;
    }
  }
}
