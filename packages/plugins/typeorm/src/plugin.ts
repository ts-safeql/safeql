import {
  ast,
  definePlugin,
  type ExpressionContext,
  NODE_POSTGRES_TYPES,
  type PluginTypeFacts,
  type ResolveQueryContext,
  type StatementKind,
  type TextQuery,
} from "@ts-safeql/plugin-utils";
import type { TSESTree } from "@typescript-eslint/utils";
import { runMigrations } from "./migrate";
import { QueryBuilders } from "./query-builders";

type TypeormPluginConfig = {
  /** The file that exports your `DataSource`. Set it to check the queries you write with the query builder. */
  dataSource?: string;
};

type ExpressionParams = { node: TSESTree.Expression; context: ExpressionContext };

export default definePlugin({
  name: "typeorm",
  package: "@ts-safeql/plugin-typeorm",
  setup({ dataSource }: TypeormPluginConfig = {}) {
    const queryBuilders = dataSource === undefined ? undefined : new QueryBuilders(dataSource);
    const methods = ["query", ...(queryBuilders ? QueryBuilders.TERMINALS : [])];

    return {
      connectionDefaults: { overrides: { types: NODE_POSTGRES_TYPES } },
      queryNodeKinds: [{ kind: "CallExpression", callee: { property: { nameIn: methods } } }],
      resolveQuery: (context) => queryBuilders?.resolve(context) ?? resolveQuery(context),
      onTarget: ({ node, context }) => {
        return isTypeormMethod(node.tag, "sql", context.types)
          ? { transform: toResult, sendsUntypedValues: true }
          : undefined;
      },
      onExpression,
      migrate: runMigrations,
    };
  },
});

function resolveQuery({ node, types }: ResolveQueryContext): TextQuery | "skip" {
  const [text, values] = node.arguments;

  if (!text || text.type === "SpreadElement" || !isTypeormMethod(node.callee, "query", types)) {
    return "skip";
  }

  const isEntity = types.getTypeText(node.callee.object).startsWith("typeof ");

  return {
    kind: "text",
    node: text,
    values: readValues(values),
    transform: toResult,
    skipTypeAnnotations: isEntity,
  };
}

function onExpression({ node, context }: ExpressionParams): string | false | undefined {
  const tag = node.parent?.parent;

  if (tag?.type !== "TaggedTemplateExpression" || !isTypeormMethod(tag.tag, "sql", context.types)) {
    return undefined;
  }

  if (context.types.getTypeText(node) === "null") {
    return "NULL";
  }

  return isFunction(context) ? false : undefined;
}

function isTypeormMethod(
  node: TSESTree.Node,
  name: string,
  types: PluginTypeFacts,
): node is TSESTree.MemberExpression {
  return (
    node.type === "MemberExpression" &&
    node.property.type === "Identifier" &&
    node.property.name === name &&
    types.isImportedFrom({ node: node.property, moduleName: "typeorm" })
  );
}

function isFunction({ unstable_typescript }: ExpressionContext): boolean {
  if (unstable_typescript === null) {
    return false;
  }

  const { checker, tsNode } = unstable_typescript;
  const type = checker.getTypeAtLocation(tsNode);
  const types = type.isUnion() ? type.types : [type];
  return types.some((each) => each.getCallSignatures().length > 0);
}

function readValues(
  argument: TSESTree.CallExpressionArgument | undefined,
): TSESTree.Expression[] | undefined {
  if (argument === undefined) {
    return [];
  }

  const list = ast.estree.unwrap(argument);
  const elements = list.type === "ArrayExpression" ? list.elements : [null];

  const values = elements.flatMap((element) => {
    return element === null || element.type === "SpreadElement" ? [] : [element];
  });

  return values.length === elements.length ? values : undefined;
}

function toResult(statement: StatementKind): string {
  return statement === "update" || statement === "delete" ? "[{type}[], number]" : "{type}[]";
}
