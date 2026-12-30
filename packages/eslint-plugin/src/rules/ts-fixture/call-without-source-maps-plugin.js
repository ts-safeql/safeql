import { definePlugin } from "@ts-safeql/plugin-utils";

export default definePlugin({
  name: "call-without-source-maps-plugin",
  package: "./src/rules/ts-fixture/call-without-source-maps-plugin.js",
  setup: () => ({
    queryNodeKinds: [{ kind: "CallExpression", callee: { property: { nameIn: ["run"] } } }],
    resolveQuery: () => ({ kind: "sql", text: "SELECT 1 AS one" }),
  }),
});
