// @ts-check

import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";
import safeql from "@ts-safeql/eslint-plugin/config";

export default defineConfig({
  files: ["src/**/*.ts"],
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: {
      projectService: true,
    },
  },
  extends: [
    safeql.configs.connections([
      {
        migrationsDir: "migrations_client1",
        connectionUrl: "postgres://postgres:postgres@localhost:55432/postgres",
        targets: [{ wrapper: "client1.+(query|queryOne|queryOneOrNone)" }],
      },
      {
        migrationsDir: "migrations_client2",
        connectionUrl: "postgres://postgres:postgres@localhost:55432/postgres",
        targets: [{ wrapper: "client2.+(query|queryOne|queryOneOrNone)" }],
      },
    ]),
  ],
});
