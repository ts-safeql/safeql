---
"@ts-safeql/eslint-plugin": patch
---

`eslint --concurrency` works in projects that use `migrationsDir`. Threads that need the same database wait for one build, instead of each building it.

```bash
eslint --concurrency 3
# before: duplicate key value violates unique constraint "pg_database_datname_index"
```
