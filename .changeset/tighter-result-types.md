---
"@ts-safeql/eslint-plugin": minor
---

More columns that can never be NULL lose their `| null`. Annotations written with the looser type are reported until `eslint --fix` updates them, or until you apply each suggestion when `enforceType` is `"suggest"`.

- `DELETE` and `UPDATE` `RETURNING` columns are narrowed by `WHERE`, like `SELECT`.
- Whole-row references such as `SELECT m FROM member m`.
- Scalar subqueries that always return one row.
- Expressions, `OR` branches, `IN (subquery)` and row `=` narrowed by `WHERE` and `HAVING`.
- Aggregates under a `HAVING` that tests their value, like `HAVING count(*) > 0`.
- `enum_range()`, `enum_first()`, `enum_last()`, `lower_inc()`, `upper_inc()`, `array_replace()`, and the `_strict` and `_unique` object aggregates.
- SQL value functions in `FROM`, and the ordinality column of a scalar function.

One type gets looser because it was wrong: an aggregate query without `GROUP BY` returns a row even with no input, so a `WHERE` filter no longer makes its values non-null.
