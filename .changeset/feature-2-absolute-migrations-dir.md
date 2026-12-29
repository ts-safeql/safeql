---
"@ts-safeql/eslint-plugin": minor
---

Accept an absolute path in `migrationsDir`, so packages of a monorepo can share one folder. If yours starts with `/` but is relative to your package, remove the slash.

```js
// 🔴 Before: read as a folder inside your package
// 🟢 After:  read as an absolute path
migrationsDir: path.join(import.meta.dirname, "packages/db/migrations"),
```
