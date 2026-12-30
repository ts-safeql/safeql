import { defineBuildConfig } from "unbuild";

export default defineBuildConfig([
  {
    entries: ["src/index", "src/plugin-test-driver"],
    declaration: true,
    sourcemap: true,
    rollup: { output: { chunkFileNames: "shared/[name].mjs" } },
    externals: [
      "@typescript-eslint/parser",
      "@typescript-eslint/typescript-estree",
      "@typescript-eslint/utils",
      "typescript",
      "tsx",
    ],
  },
]);
