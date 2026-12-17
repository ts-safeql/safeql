import { defineBuildConfig } from "unbuild";

export default defineBuildConfig([
  {
    entries: ["src/index"],
    declaration: true,
    sourcemap: true,
    externals: [
      "@ts-safeql/plugin-utils",
      "@typescript-eslint/utils",
      "kysely",
      "pg",
      "postgres",
      "tsx",
      "typescript",
    ],
  },
]);
