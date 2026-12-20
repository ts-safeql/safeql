---
"@ts-safeql/eslint-plugin": patch
---

Fix result types that said non-null where PostgreSQL returns NULL, or listed the wrong columns. Code that trusted them could fail at run time.

- Keys under `ROLLUP`, `CUBE` and `GROUPING SETS`, inside `ROW(...)` and in outer queries.
- A column of a table that shares its name with a table narrowed by a join's `ON` clause.
- A timestamp cast to `time` or `timetz`, which is NULL for an infinite timestamp.
- A window aggregate over a `RANGE` frame with an offset like `'1 month -29 days'`.
- `path + path`.
- A set-returning call in the select list beside a longer one in `GROUP BY`.
- `MERGE ... RETURNING *` lists the source columns first.
- `(value).*` on a composite gives one column per field.
- `ARRAY(SELECT f FROM my_function() f)` is typed by the function's composite, not `unknown[]`.
