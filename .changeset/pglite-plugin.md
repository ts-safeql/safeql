---
"@ts-safeql/plugin-pglite": minor
"@ts-safeql/plugin-utils": minor
"@ts-safeql/eslint-plugin": minor
"@ts-safeql/plugin-kysely": minor
---

You can now check queries without a PostgreSQL server. The new `@ts-safeql/plugin-pglite` applies your `.sql` migrations to [PGlite](https://pglite.dev), which runs inside Node.js, so linting needs no Docker and no connection URL, on your machine or in CI.

```js
safeql.configs.connections({
  migrationsDir: "./migrations",
  plugins: [pglite()],
  targets: [{ tag: "sql" }],
});
```

It also runs Kysely migrations: use `plugins: [pglite(), kysely()]`. The Kysely plugin no longer needs `pg` to run them.

Plugin authors can host migrations in a database of their own with the new `createShadowDatabase` hook.
