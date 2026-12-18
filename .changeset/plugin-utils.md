---
"@ts-safeql/plugin-utils": major
---

Plugin API v2. Plugins ask type questions through `context.types` instead of the TypeScript checker, so they keep working with TypeScript 7. Plugins that still need the checker can use `context.unstable_typescript`.

Some hook arguments and `ast` helpers were renamed or removed. The [migration guide](https://safeql.dev/guide/migrating-to-v6#plugin-authors) lists each change.
