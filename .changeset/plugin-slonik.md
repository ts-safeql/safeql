---
"@ts-safeql/plugin-slonik": major
---

A query that embeds a `sql.fragment` holding `sql.json()` or another typed helper was skipped and is now checked, so it may report errors that 5.x missed.

Schemas in `sql.type()` are checked against the values Slonik returns: `bigint` for `int8`; `number` for `numeric`, timestamps and `interval`; and `string` for `date` and `uuid`.
