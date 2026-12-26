---
"@ts-safeql/eslint-plugin": patch
"@ts-safeql/plugin-postgres-js": patch
"@ts-safeql/plugin-slonik": patch
---

With postgres.js or Slonik, a target with `skipTypeAnnotations` now turns off type checks only for the tags it names, so a wrong type on any other tag is an error again.

```ts
// targets: [{ tag: "legacySql", skipTypeAnnotations: true }]
sql<{ id: string }[]>`SELECT id FROM users`;
// reported again: id is a number
```

A tag with another name, such as the `tx` of a transaction, is checked too. With several connections, a tag that a target names is checked only on the connections that name it.
