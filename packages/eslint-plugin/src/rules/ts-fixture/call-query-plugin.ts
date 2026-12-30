import { definePlugin, type QuerySourceMapEntry } from "@ts-safeql/plugin-utils";

type Config = {
  error?: string;
  text?: string;
  sourcemaps?: QuerySourceMapEntry[];
  skipTypeAnnotations?: boolean;
};

export default definePlugin({
  name: "call-query-dry-plugin",
  package: "./src/rules/ts-fixture/call-query-plugin.ts",
  setup(config: Config = {}) {
    const { error, text = "SELECT 1 AS one", sourcemaps = [], skipTypeAnnotations } = config;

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

        return { kind: "sql", text, sourcemaps, skipTypeAnnotations };
      },
    };
  },
});
