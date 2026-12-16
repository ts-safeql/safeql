import { definePlugin } from "@ts-safeql/plugin-utils";
import fs from "node:fs";
import postgres from "postgres";

type Config = { databaseUrl: string; openedLog: string };

export default definePlugin({
  name: "logged-connection",
  package: "./src/rules/ts-fixture/logged-connection-plugin.ts",
  setup({ databaseUrl, openedLog }: Config) {
    return {
      createConnection: {
        cacheKey: `safeql-logged-connection://${openedLog}`,
        handler: () => openConnection({ databaseUrl, openedLog }),
      },
    };
  },
});

async function openConnection({ databaseUrl, openedLog }: Config) {
  fs.appendFileSync(openedLog, "opened\n");
  return postgres(databaseUrl);
}
