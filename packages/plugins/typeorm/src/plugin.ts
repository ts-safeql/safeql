import {
  ast,
  definePlugin,
  NODE_POSTGRES_TYPES,
  type ResolveQueryContext,
  type StatementKind,
  type TextQuery,
} from "@ts-safeql/plugin-utils";
import type { TSESTree } from "@typescript-eslint/utils";

export default definePlugin({
  name: "typeorm",
  package: "@ts-safeql/plugin-typeorm",
  setup() {
    return {
      connectionDefaults: { overrides: { types: NODE_POSTGRES_TYPES } },
      queryNodeKinds: [{ kind: "CallExpression", callee: { property: { nameIn: ["query"] } } }],
      resolveQuery,
    };
  },
});

function resolveQuery({ node, types }: ResolveQueryContext): TextQuery | "skip" {
  const [text, values] = node.arguments;

  if (
    !text ||
    text.type === "SpreadElement" ||
    node.callee.type !== "MemberExpression" ||
    !types.isImportedFrom({ node: node.callee.property, moduleName: "typeorm" })
  ) {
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
