---
"@ts-safeql/eslint-plugin": minor
---

`SELECT * FROM my_function()` no longer types every column as nullable. For a set-returning `LANGUAGE sql` function, SafeQL reads the function's body, as it does for a view, so a function that returns `SETOF member` keeps the `NOT NULL` columns of `member` non-null.

This covers `RETURNS SETOF`, `RETURNS TABLE`, OUT parameters and column definition lists, with text or `BEGIN ATOMIC` bodies. Columns stay nullable when the body can't be read, such as another language or more than one statement.
