// @ts-check

import { defineConfig } from "eslint/config";
import safeql from "@ts-safeql/eslint-plugin/config";
import pglite from "@ts-safeql/plugin-pglite";
import tseslint from "typescript-eslint";

export default defineConfig({
  files: ["src/**/*.ts"],
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: {
      projectService: true,
    },
  },
  extends: [
    safeql.configs.connections({
      migrationsDir: "./migrations",
      plugins: [pglite()],
      targets: [{ tag: "sql", transform: "{type}[]" }],
    }),
  ],
});
