import { type TypeCheckContext, type TypeCheckReport, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import { ZodSchemaFixer } from "./schema-fixer";
import { ZodSchemaReader } from "./schema-reader";
import { ZodSchemaWriter } from "./schema-writer";

export interface ZodAnnotatorOptions {
  /**
   * Position of the Zod schema argument in the tagged call expression.
   * For `sql(mySchema)\`...\`` this is `0` (the default).
   * For `sql(conn, mySchema)\`...\`` this would be `1`.
   */
  schemaArgIndex?: number;
}

/**
 * Creates a {@link TypeCheckContext.typeCheck} callback that checks whether a
 * Zod schema accepts the rows the query returns. When it doesn't, it reports
 * the schema the query needs, with a fix that changes only the wrong parts of a
 * schema written in the call. A fix that would lose a check, a comment or a
 * shared schema is left out.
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
    const { node, output, sourceCode, getComparableString } = ctx;
    const program = ctx.unstable_typescript;

    if (node.tag.type !== "CallExpression" || program === null) {
      return undefined;
    }

    const schema = findSchemaNode(program.tsNode, schemaArgIndex);

    if (schema === undefined) {
      return undefined;
    }

    const reader = new ZodSchemaReader(program.checker);

    if (reader.accepts(schema, output)) {
      return undefined;
    }

    const namespace = reader.findNamespace(schema);
    const writer = new ZodSchemaWriter({ namespace: namespace ?? "z", getComparableString });
    const fixer = new ZodSchemaFixer({ reader, writer, sourceCode });
    const text = namespace === null ? null : fixer.fix(schema, output);

    return {
      message: `Zod schema does not match query result.\n\tExpected: ${writer.write(output)}`,
      node: node.tag,
      fix: text === null ? undefined : { node: node.tag.arguments[schemaArgIndex], text },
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

  return schemaArg && !typescript.isSpreadElement(schemaArg)
    ? unwrapParentheses(schemaArg)
    : undefined;
}

function unwrapParentheses(node: ts.Expression): ts.Expression {
  return typescript.isParenthesizedExpression(node) ? unwrapParentheses(node.expression) : node;
}
