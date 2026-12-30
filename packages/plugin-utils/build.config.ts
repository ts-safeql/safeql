import { defineBuildConfig } from "unbuild";

export default defineBuildConfig([
  {
    entries: ["src/index", "src/plugin-test-driver"],
    declaration: true,
    sourcemap: true,
    rollup: { output: { chunkFileNames: "shared/plugin-utils.mjs" } },
    externals: [
      "@typescript-eslint/parser",
      "@typescript-eslint/typescript-estree",
      "@typescript-eslint/utils",
      "typescript",
      "tsx",
    ],
  },
]);
