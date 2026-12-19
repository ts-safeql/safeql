---
"@ts-safeql/eslint-plugin": minor
---

More result columns that can never be NULL are typed non-null.

- `DELETE` and `UPDATE` `RETURNING` columns are narrowed by `WHERE`, like `SELECT`.
- Whole-row references such as `select m from member m`.
- `enum_range()`, `enum_first()`, `enum_last()`, `lower_inc()`, `upper_inc()`, `array_replace()`, and the `_strict` and `_unique` object aggregates.
- Scalar subqueries that always return one row.
- SQL value functions in `FROM`, and the ordinality column of a scalar function.
- Expressions, `OR` branches, `IN (subquery)` and row `=` are narrowed by `WHERE` and `HAVING`.
- A `HAVING` that needs an aggregate's value, like `HAVING count(*) > 0`, proves the group has rows.
- A `WHERE` filter no longer makes a value non-null in an aggregate query without `GROUP BY`, which returns a row even with no input.
