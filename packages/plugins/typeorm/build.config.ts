import { defineBuildConfig } from "unbuild";

export default defineBuildConfig([
  {
    entries: ["src/index", "src/build-database"],
    declaration: true,
    sourcemap: true,
    externals: [
      "@ts-safeql/plugin-utils",
      "@typescript-eslint/utils",
      "rolldown",
      "tinyglobby",
      "typeorm",
    ],
  },
]);
