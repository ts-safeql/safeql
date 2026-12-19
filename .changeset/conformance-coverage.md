---
"@ts-safeql/eslint-plugin": minor
---

More result columns get a type as tight as PostgreSQL can return.

- Parameters in `SET (a, b) = ($1, $2)` take each column's nullability, as in a plain `SET`.
- A column written from a parameter that another column refuses NULL for is non-null.
- `nextval()` is non-null.
- With `checkUnions`, a text array whose CHECK keeps its elements within a list is an array of those values.
- With `checkUnions`, a set operation over CHECK-list columns keeps the list.
- A simple `CASE col WHEN 'x' THEN col` arm reads `col` as non-null.
