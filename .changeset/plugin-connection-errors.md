---
"@ts-safeql/eslint-plugin": patch
---

When a plugin opens the database connection, a mistake in one query is now reported on that query. Before, with a plugin loaded from a local file, it stopped SafeQL from checking any query until ESLint restarted.
