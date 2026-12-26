---
"@ts-safeql/plugin-kysely": patch
---

Editing a Kysely TypeScript migration now takes effect in an open editor. Before, SafeQL kept using the first version it had loaded, so a column you had just added was reported as missing until you restarted ESLint.

The same goes for files that your migrations import.
