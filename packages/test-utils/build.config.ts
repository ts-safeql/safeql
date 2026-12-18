import { defineBuildConfig } from "unbuild";

export default defineBuildConfig([
  {
    entries: ["src/index", "src/rule-tester", "src/package-entries"],
    externals: ["@typescript-eslint/parser", "@typescript-eslint/rule-tester", "vitest"],
    declaration: true,
    sourcemap: true,
    rollup: {
      inlineDependencies: true,
    },
  },
]);
