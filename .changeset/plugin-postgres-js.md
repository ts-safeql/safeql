---
"@ts-safeql/plugin-postgres-js": patch
---

A project's own generic `Sql<T>` type is no longer checked as a postgres.js client, and `sql({ name, age })` or `sql([a, b])` with values known only at runtime is no longer reported as invalid SQL.

`sql.typed(value, oid)`, `sql.array(...)` and `sql.json(...)` have the type postgres.js sends. Before, they were read as untyped values or column names.
