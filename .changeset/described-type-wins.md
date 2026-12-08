---
"@ts-safeql/generate": patch
---

Use the type PostgreSQL describes when AST inference is unknown or resolves an array for a non-array column. Previously `--fix` could write `unknown` or an array type for expressions such as `to_char(now(), 'YYYY')` or `'x:' || gen_random_uuid()`.
