---
"@ts-safeql/plugin-slonik": major
---

Queries that embed a typed `sql.fragment` are now checked, so new errors may appear. Schemas in `sql.type()` are checked against what Slonik returns, such as `bigint` for `int8`.
