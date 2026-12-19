---
"@ts-safeql/eslint-plugin": patch
---

SafeQL reads its catalog without going through casts, functions or operators a user defined.

- No crash when a user cast replaces a built-in one.
- Foreign keys still count when a user function in `pg_catalog` shadows a built-in one.
- Schema changes are still seen when a user cast replaces a built-in one.
