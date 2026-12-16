import { defineConfig } from "@ts-safeql/eslint-plugin";

export default defineConfig({
  connections: {
    migrationsDir: "migrations",
    connectionUrl: "postgres://postgres:postgres@localhost:55432/postgres",
    targets: [{ tag: "sql", transform: "{type}[]" }],
  },
});
