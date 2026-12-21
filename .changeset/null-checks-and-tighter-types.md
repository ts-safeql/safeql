---
"@ts-safeql/eslint-plugin": patch
---

A value that can be `null` written into a `NOT NULL` column is now an error in your editor, instead of a failure when the query runs.

```ts
const name: string | null = form.name;

// null value in column "name" of relation "member" violates not-null constraint
sql`INSERT INTO member (name) VALUES (${name})`;
```

A few more results also lose their `| null`: `RETURNING` columns joined with `ON` in `UPDATE ... FROM`, `DELETE ... USING` and `MERGE`, and the functions `array_positions()`, `string_to_array()`, `array_shuffle()`, `array_sample()` and `json_agg_strict()`.
