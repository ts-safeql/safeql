---
"@ts-safeql/eslint-plugin": patch
---

`migrationsDir` can now be an absolute path, so packages of a monorepo can share one migrations folder.

```js
migrationsDir: path.join(import.meta.dirname, "packages/db/migrations"),
```
