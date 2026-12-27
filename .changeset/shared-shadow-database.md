---
"@ts-safeql/eslint-plugin": patch
---

`eslint --concurrency` now works in projects that use `migrationsDir`, and later runs start faster. SafeQL keeps the database it builds from your migrations and uses it until one of them changes.

```bash
eslint --concurrency 3
# before: duplicate key value violates unique constraint "pg_database_datname_index"
```

When a plugin runs your migrations, as the Kysely plugin does, each new ESLint process still builds the database, once for all of its threads. Give ESLint processes that run at the same time their own `databaseName` in that case.
