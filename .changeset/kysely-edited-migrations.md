---
"@ts-safeql/plugin-kysely": patch
---

Editing a Kysely TypeScript migration now takes effect in an open editor. Before, SafeQL kept using the first version it had loaded, so a column you had just added was reported as missing until you restarted ESLint.

Files imported at the top of a migration are read again too, whenever something in the migrations folder changes.
