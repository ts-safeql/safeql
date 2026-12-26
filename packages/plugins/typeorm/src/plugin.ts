import { definePlugin } from "@ts-safeql/plugin-utils";
import { TypeormQueryReader } from "./typeorm-queries";

export default definePlugin({
  name: "typeorm",
  package: "@ts-safeql/plugin-typeorm",
  setup() {
    return {
      queryNodeKinds: [{ kind: "CallExpression", callee: { property: { nameIn: ["query"] } } }],
      resolveQuery: (context) => new TypeormQueryReader(context.types).resolveCall(context),
    };
  },
});
