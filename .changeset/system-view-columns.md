---
"@ts-safeql/eslint-plugin": patch
---

Columns of system views such as `pg_indexes` and `information_schema.columns` now keep the types their definitions imply, instead of being typed `| null`.
