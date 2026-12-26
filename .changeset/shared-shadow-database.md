---
"@ts-safeql/eslint-plugin": patch
---

ESLint starts faster in projects that use `migrationsDir`, and `eslint --concurrency` works in them. SafeQL keeps the database it builds from your `.sql` files and uses it until one of them changes, instead of building it again for every ESLint process.

```bash
eslint --concurrency 3
# before: duplicate key value violates unique constraint "pg_database_datname_index"
```

Threads and processes that need the same database wait for one build. An editor that is open while another process builds the database again goes on with the new one. When a plugin runs your migrations, as the Kysely plugin does, each new process still builds the database, once for all of its threads.
