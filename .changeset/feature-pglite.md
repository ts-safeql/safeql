---
"@ts-safeql/plugin-pglite": minor
---

New plugin: check queries without a PostgreSQL server. It applies your `.sql` or Kysely migrations to [PGlite](https://pglite.dev), which runs inside Node.js. For Kysely migrations, use `plugins: [pglite(), kysely()]`.

```js
safeql.configs.connections({
  // 🔴 Before: databaseUrl: "postgres://localhost:5432/app",
  // 🟢 After:
  migrationsDir: "./migrations",
  plugins: [pglite()],
  targets: [{ tag: "sql" }],
});
```
