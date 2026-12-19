import { definePlugin } from "@ts-safeql/plugin-utils";

export default definePlugin({
  name: "call-legacy-type-check-plugin",
  package: "./src/rules/ts-fixture/call-legacy-type-check-plugin.js",
  setup() {
    return {
      queryNodeKinds: [{ kind: "CallExpression", callee: { property: { nameIn: ["run"] } } }],
      resolveQuery() {
        return { kind: "sql", text: "SELECT 1 AS one", sourcemaps: [], typeCheck: checkFragment };
      },
    };
  },
});

function checkFragment() {
  return [{ kind: "incorrect-type-annotation", expected: "string", actual: "number" }];
}
