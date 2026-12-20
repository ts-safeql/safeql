---
"@ts-safeql/eslint-plugin": minor
---

More parameters and columns get the exact type PostgreSQL gives them, so there is less `| null` to handle.

- Parameters in `SET (a, b) = ($1, $2)` take each column's nullability, as in a plain `SET`.
- A nullable column filled by a parameter comes back non-null when the same parameter also fills a `NOT NULL` column.
- `nextval()` is non-null.
- With `checkUnions`, a text array whose CHECK limits its elements to a list is an array of those values, and a set operation over such columns keeps the list.
- In `CASE col WHEN 'x' THEN col`, the arm's `col` is non-null.
- With `checkUnions`, a domain built on a case-insensitive domain is a `string`, since PostgreSQL accepts other spellings of its CHECK list.
