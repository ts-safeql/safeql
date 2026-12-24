import type { TSESTree } from "@typescript-eslint/utils";
import {
  ast,
  definePlugin,
  quoteIdentifier,
  quoteLiteral,
  type PluginTypeFacts,
} from "@ts-safeql/plugin-utils";
import { createZodAnnotator } from "@ts-safeql/zod-annotator";

const checkTypeSchema = createZodAnnotator({ schemaArgIndex: 0 });
const checkPreparedSchema = createZodAnnotator({ schemaArgIndex: 1 });

const TYPE_CAST_MAP: Record<string, string> = {
  json: "$N::json",
  jsonb: "$N::jsonb",
  binary: "$N::bytea",
  date: "$N::date",
  timestamp: "$N::timestamptz",
  interval: "$N::interval",
  uuid: "$N::uuid",
};

export default definePlugin({
  name: "slonik",
  package: "@ts-safeql/plugin-slonik",
  setup() {
    return {
      connectionDefaults: {
        enforceType: "suggest",
        overrides: {
          types: {
            int8: "bigint",
            numeric: "number",
            date: { parameter: "DateSqlToken", return: "string" },
            timestamp: { parameter: "TimestampSqlToken", return: "number" },
            timestamptz: { parameter: "TimestampSqlToken", return: "number" },
            interval: { parameter: "IntervalSqlToken", return: "number" },
            json: { parameter: "JsonSqlToken", return: "any" },
            jsonb: { parameter: "JsonBinarySqlToken", return: "any" },
            uuid: { parameter: "UuidSqlToken", return: "string" },
            point: "any",
            circle: "any",
            int4range: "any",
            int8range: "any",
            numrange: "any",
            daterange: "any",
            tsrange: "any",
            tstzrange: "any",
            "enum[]": "string",
          },
        },
      },
      onTarget: ({ node, context }) => {
        const builder = new SlonikExpressionSqlBuilder(context.types);

        if (!builder.isSlonikMethod(node.tag)) {
          return undefined;
        }

        switch (ast.estree.getMethodName({ node: node.tag })) {
          case "fragment":
            return false;
          case "unsafe":
          case "typeAlias":
            return { skipTypeAnnotations: true };
          case "type":
            return { typeCheck: checkTypeSchema };
          case "prepared":
            return { typeCheck: checkPreparedSchema };
          default:
            return undefined;
        }
      },
      onExpression: ({ node, context }) => {
        const builder = new SlonikExpressionSqlBuilder(context.types);
        const inlined = builder.buildExpressionSql(node, new Set());

        if (typeof inlined === "string") {
          return { sql: inlined, values: builder.listValues(node, new Set()) };
        }

        if (inlined === false) {
          return false;
        }

        return builder.isFragmentTokenType(node, context.typeText) ? false : undefined;
      },
    };
  },
});

class SlonikExpressionSqlBuilder {
  constructor(private readonly types: PluginTypeFacts) {}

  buildExpressionSql(
    node: TSESTree.Expression,
    visited: Set<TSESTree.Expression>,
  ): string | false | undefined {
    const expression = ast.estree.unwrap(node);

    switch (expression.type) {
      case "Identifier": {
        const initializer = this.types.resolveInitializer(expression);

        if (initializer === null || visited.has(initializer)) {
          return undefined;
        }

        const sql = this.buildExpressionSql(initializer, new Set(visited).add(initializer));
        const isToken = ast.estree.unwrap(initializer).type === "CallExpression";

        return typeof sql === "string" && isToken && this.types.isReassignable(expression)
          ? false
          : sql;
      }
      case "TaggedTemplateExpression":
        if (!this.isSlonikFragmentExpression(expression)) {
          return undefined;
        }

        return this.buildFragmentSql(expression.quasi, visited);
      case "CallExpression":
        return this.buildCallSql(expression);
      default:
        return undefined;
    }
  }

  listValues(
    node: TSESTree.Expression,
    visited: ReadonlySet<TSESTree.Expression>,
  ): readonly TSESTree.Expression[] {
    const expression = ast.estree.unwrap(node);

    switch (expression.type) {
      case "Identifier": {
        const initializer = this.types.resolveInitializer(expression);

        return initializer === null || visited.has(initializer)
          ? []
          : this.listValues(initializer, new Set(visited).add(initializer));
      }
      case "CallExpression": {
        const method = ast.estree.getMethodName({ node: expression }) ?? "";
        const [value] = expression.arguments;
        const isValueToken = method in TYPE_CAST_MAP || method === "array";
        return isValueToken && value && value.type !== "SpreadElement" ? [value] : [];
      }
      default:
        return [];
    }
  }

  isFragmentTokenType(node: TSESTree.Expression, typeText: string): boolean {
    if (typeText.includes("FragmentSqlToken")) {
      return true;
    }

    const propertyNames = new Set(this.types.listPropertyNames(node));

    return (
      ["sql", "values", "type"].every((name) => propertyNames.has(name)) &&
      !propertyNames.has("parser")
    );
  }

  isSlonikMethod(node: TSESTree.Expression): boolean {
    const root = ast.estree.getRootIdentifier({ node });
    return root !== undefined && this.types.isImportedFrom({ node: root, moduleName: "slonik" });
  }

  private buildFragmentSql(
    template: TSESTree.TemplateLiteral,
    visited: Set<TSESTree.Expression>,
  ): string | false {
    return ast.estree.resolveTemplateText(template, (node) => {
      return this.buildExpressionSql(node, visited) ?? false;
    });
  }

  private buildCallSql(node: TSESTree.CallExpression): string | false | undefined {
    const method = ast.estree.getMethodName({ node });

    if (method === undefined || !this.isSlonikMethod(node.callee)) {
      return undefined;
    }

    const typeCast = TYPE_CAST_MAP[method];

    if (typeCast) {
      return typeCast;
    }

    const [firstArg, secondArg] = node.arguments;

    switch (method) {
      case "array":
        return this.buildArraySql(secondArg);
      case "unnest":
        return buildUnnestSql(secondArg);
      case "identifier":
        return buildIdentifierSql(firstArg);
      case "literalValue":
        return buildLiteralValueSql(firstArg);
      case "join":
        return false;
      default:
        return undefined;
    }
  }

  private buildArraySql(arg: TSESTree.CallExpressionArgument | undefined): string | false {
    const memberType = ast.estree.getStringValue(arg);

    if (memberType !== undefined) {
      return `$N::${memberType}[]`;
    }

    return arg !== undefined && this.isSlonikFragmentExpression(arg) ? "$N" : false;
  }

  private isSlonikFragmentExpression(node: TSESTree.CallExpressionArgument): boolean {
    if (node.type === "SpreadElement") {
      return false;
    }

    const current = ast.estree.unwrap(node);

    return (
      current.type === "TaggedTemplateExpression" &&
      ast.estree.getMethodName({ node: current.tag }) === "fragment" &&
      this.isSlonikMethod(current.tag)
    );
  }
}

function buildIdentifierSql(arg: TSESTree.CallExpressionArgument | undefined): string | false {
  if (arg?.type !== "ArrayExpression") {
    return false;
  }

  const parts = ast.estree.getStringLiterals({ nodes: arg.elements });
  return parts && parts.length > 0 ? parts.map(quoteIdentifier).join(".") : false;
}

function buildLiteralValueSql(arg: TSESTree.CallExpressionArgument | undefined): string | false {
  const value = ast.estree.getStringValue(arg);
  return value === undefined ? false : quoteLiteral(value);
}

function buildUnnestSql(arg: TSESTree.CallExpressionArgument | undefined): string | false {
  if (arg?.type !== "ArrayExpression") {
    return false;
  }

  const parts = ast.estree.getStringLiterals({ nodes: arg.elements });

  if (!parts) {
    return false;
  }

  const types = parts.map((part) => `$N::${part}[]`);

  return types.length > 0 ? `unnest(${types.join(", ")})` : false;
}
