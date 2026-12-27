import { definePlugin } from "@ts-safeql/plugin-utils";

export default definePlugin({
  name: "tag-transform-test",
  package: "./src/rules/ts-fixture/tag-transform-plugin.ts",
  setup() {
    return { onTarget: () => ({ transform: "[{type}[], Meta]" }) };
  },
});
