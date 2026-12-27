---
"@ts-safeql/eslint-plugin": minor
"@ts-safeql/plugin-utils": minor
---

A plugin can say what a `sql` tag returns, so its users don't have to set a target. Return a `transform` from `onTarget`:

```ts
onTarget: () => ({ transform: "{type}[]" });
```

With `skipsUnknownValues`, a value whose PostgreSQL type SafeQL doesn't know, such as an object sent as JSON, is no longer an error.
