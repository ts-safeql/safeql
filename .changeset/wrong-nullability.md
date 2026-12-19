---
"@ts-safeql/eslint-plugin": patch
---

Fix result types that PostgreSQL contradicts.

- Keys under `ROLLUP`, `CUBE` and `GROUPING SETS` can be NULL inside `ROW(...)` items and in outer queries.
- A join's `ON` clause no longer narrows a same-named table outside the join.
- Casting a timestamp to `time` or `timetz` can be NULL, since infinite timestamps give NULL.
- `MERGE ... RETURNING *` lists the source columns first.
- A `RANGE` frame whose interval offset mixes signs, such as `'1 month -29 days'`, can be empty.
- `path + path` can be NULL.
- A set-returning call in the select list can be NULL when a longer one runs in `GROUP BY`.
- `(value).*` on a composite expands to one column per field.
- `ARRAY(SELECT f FROM my_function() f)` is no longer `unknown[]` when the function returns a composite.
