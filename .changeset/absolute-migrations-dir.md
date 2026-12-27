---
"@ts-safeql/eslint-plugin": patch
---

`migrationsDir` can now be an absolute path, so the packages of a monorepo can share one migrations folder.

```js
migrationsDir: path.join(import.meta.dirname, "packages/db/migrations"),
```

A path that starts with `/` is no longer read relative to your package. If yours does, remove the slash.
