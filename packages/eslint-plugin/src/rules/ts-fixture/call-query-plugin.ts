import { definePlugin } from "@ts-safeql/plugin-utils";

type Config = { error?: string; text?: string; skipTypeAnnotations?: boolean };

export default definePlugin({
  name: "call-query-dry-plugin",
  package: "./src/rules/ts-fixture/call-query-plugin.ts",
  setup({ error, text = "SELECT 1 AS one", skipTypeAnnotations }: Config = {}) {
    return {
      queryNodeKinds: [
        {
          kind: "CallExpression",
          callee: {
            property: {
              nameIn: ["run", "get", "getOrThrow", "prepare", "iterate"],
            },
          },
        },
      ],
      resolveQuery() {
        if (error !== undefined) {
          throw new Error(error);
        }

        return { kind: "sql", text, sourcemaps: [], skipTypeAnnotations };
      },
    };
  },
});
