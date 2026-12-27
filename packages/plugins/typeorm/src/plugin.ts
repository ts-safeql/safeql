import {
  definePlugin,
  NODE_POSTGRES_TYPES,
  type ResolveQueryContext,
  type StatementKind,
  type TextQuery,
} from "@ts-safeql/plugin-utils";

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
  const [text] = node.arguments;

  if (
    !text ||
    text.type === "SpreadElement" ||
    node.callee.type !== "MemberExpression" ||
    !types.isImportedFrom({ node: node.callee.property, moduleName: "typeorm" })
  ) {
    return "skip";
  }

  const isEntity = types.getTypeText(node.callee.object).startsWith("typeof ");
  return { kind: "text", node: text, transform: toResult, skipTypeAnnotations: isEntity };
}

function toResult(statement: StatementKind): string {
  return statement === "update" || statement === "delete" ? "[{type}[], number]" : "{type}[]";
}
