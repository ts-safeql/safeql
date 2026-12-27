---
"@ts-safeql/eslint-plugin": patch
---

With the postgres.js plugin, `skipTypeAnnotations` now turns off type checks for the tag you set it on, and only for that tag. Before, it could turn them off for every tag, or for none.

```ts
// targets: [{ tag: "legacySql", skipTypeAnnotations: true }]
sql<{ id: string }[]>`SELECT id FROM users`;
// reported now: id is a number
```

This includes the `tx` of a transaction. To skip its types too, name it: `tag: "@(sql|tx)"`.
