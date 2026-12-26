---
"@ts-safeql/eslint-plugin": patch
---

Linting is faster: SafeQL's own work on each query takes a little over half the time it did. It now looks up which function or operator a query means once per database, instead of every time a query uses it.
