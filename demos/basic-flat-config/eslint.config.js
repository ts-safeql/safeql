// @ts-check

import { defineConfig } from "eslint/config";
import safeql from "@ts-safeql/eslint-plugin/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  ...tseslint.configs.recommendedTypeCheckedOnly,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
      },
    },
  },
  safeql.configs.connections({
    databaseUrl: "postgres://postgres:postgres@localhost:55432/safeql_basic_flat_config",
    targets: [{ tag: "sql", transform: "{type}[]" }],
  }),
);
