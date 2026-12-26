import { definePlugin, NODE_POSTGRES_TYPES } from "@ts-safeql/plugin-utils";
import { TypeormQueryReader } from "./typeorm-queries";

export default definePlugin({
  name: "typeorm",
  package: "@ts-safeql/plugin-typeorm",
  setup() {
    return {
      connectionDefaults: { overrides: { types: NODE_POSTGRES_TYPES } },
      onTarget: ({ node, context }) => new TypeormQueryReader(context.types).matchTag(node),
      onWrapper: ({ node, context }) => new TypeormQueryReader(context.types).matchWrapper(node),
      onExpression: ({ node, context }) => {
        return new TypeormQueryReader(context.types).matchValue({ node, context });
      },
      queryNodeKinds: [{ kind: "CallExpression", callee: { property: { nameIn: ["query"] } } }],
      resolveQuery: (context) => new TypeormQueryReader(context.types).resolveCall(context),
    };
  },
});
