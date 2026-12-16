import { defineBuildConfig } from "unbuild";

export default defineBuildConfig([
  {
    entries: ["src/index", "src/rule-tester"],
    externals: ["@typescript-eslint/parser", "@typescript-eslint/rule-tester", "vitest"],
    declaration: true,
    sourcemap: true,
    rollup: {
      emitCJS: true,
      inlineDependencies: true,
    },
  },
]);
