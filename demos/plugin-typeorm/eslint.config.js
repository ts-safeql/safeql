// @ts-check

import { defineConfig } from "eslint/config";
import safeql from "@ts-safeql/eslint-plugin/config";
import typeorm from "@ts-safeql/plugin-typeorm";
import tseslint from "typescript-eslint";

export default defineConfig(
  {
    files: ["src/**/*.ts"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: true,
      },
    },
    extends: [
      safeql.configs.connections({
        connectionUrl: "postgres://postgres:postgres@localhost:55432/postgres",
        plugins: [typeorm({ dataSource: "src/data-source.ts" })],
      }),
    ],
  },
  { files: ["src/migrations/**"], rules: { "@ts-safeql/check-sql": "off" } },
);
