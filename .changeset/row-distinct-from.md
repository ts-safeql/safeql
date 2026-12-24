---
"@ts-safeql/eslint-plugin": patch
---

Row-wise `IS DISTINCT FROM` and `IS NOT DISTINCT FROM` are now typed as non-null booleans, even when their fields are nullable.

These comparisons never return `NULL`, matching PostgreSQL.
