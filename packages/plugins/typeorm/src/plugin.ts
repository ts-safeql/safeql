import {
  definePlugin,
  NODE_POSTGRES_TYPES,
  type ResolveQueryContext,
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

  return { kind: "text", node: text, transform: "{type}[]" };
}
