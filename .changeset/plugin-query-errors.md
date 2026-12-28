---
"@ts-safeql/eslint-plugin": patch
---

When a plugin can't read a call, such as a query builder chain, its error is now shown on that call. Before, it stopped the whole ESLint run.
