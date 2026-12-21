---
"@ts-safeql/eslint-plugin": minor
---

SafeQL now catches a value that can be null written into a `NOT NULL` column, and more columns that can never be NULL lose their `| null`.

- An `INSERT` or `UPDATE` that writes a value TypeScript says can be null into a `NOT NULL` column, or a column whose domain is `NOT NULL`, is reported with the error PostgreSQL would raise.
- `UPDATE ... FROM`, `DELETE ... USING` and `MERGE` `RETURNING` columns are narrowed by an inner join's `ON`, like `SELECT`.
- `array_positions()`, `string_to_array()`, `array_shuffle()` and `array_sample()` are nullable only when their input is.
- `json_agg_strict()` and `jsonb_agg_strict()` per group, and as window functions over a frame that holds the current row.
