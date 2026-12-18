import { definePlugin } from "@ts-safeql/plugin-utils";

export default definePlugin({
  name: "targetless-test",
  package: "./src/rules/ts-fixture/targetless-plugin.ts",
  setup() {
    return { connectionDefaults: { targets: [{}] } };
  },
});
