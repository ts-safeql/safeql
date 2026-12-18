import { definePlugin } from "@ts-safeql/plugin-utils";
import postgres from "postgres";

export default definePlugin({
  name: "worker-rule-only-hook-guard",
  package: "./src/rules/ts-fixture/rule-only-hook-plugin.ts",
  setup(config: { databaseUrl: string }) {
    return {
      createConnection: {
        cacheKey: `safeql-worker-rule-only-hook-guard://${config.databaseUrl}`,
        handler: async () => postgres(config.databaseUrl),
      },
      resolveQuery() {
        throw new Error("resolveQuery must not be called in worker path");
      },
    };
  },
});
