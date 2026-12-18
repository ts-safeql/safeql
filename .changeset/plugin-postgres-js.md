---
"@ts-safeql/plugin-postgres-js": patch
---

Fewer false reports. Your own `Sql<T>` type is no longer read as postgres.js, and `sql({ ... })`, `sql([...])`, `sql.typed`, `sql.array` and `sql.json` get the types postgres.js sends.
