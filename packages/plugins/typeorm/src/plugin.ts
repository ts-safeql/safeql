import { definePlugin, NODE_POSTGRES_TYPES } from "@ts-safeql/plugin-utils";
import { TypeormQueryReader } from "./typeorm-queries";

export default definePlugin({
  name: "typeorm",
  package: "@ts-safeql/plugin-typeorm",
  setup() {
    return {
      connectionDefaults: { overrides: { types: NODE_POSTGRES_TYPES } },
      queryNodeKinds: [{ kind: "CallExpression", callee: { property: { nameIn: ["query"] } } }],
      resolveQuery: (context) => new TypeormQueryReader(context.types).resolveCall(context),
    };
  },
});
