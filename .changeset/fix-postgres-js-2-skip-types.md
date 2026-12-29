---
"@ts-safeql/plugin-postgres-js": patch
---

Apply `skipTypeAnnotations` only to the tag you set it on. To skip the `tx` of a transaction too, use `tag: "@(sql|tx)"`.

```ts
// targets: [{ tag: "legacySql", skipTypeAnnotations: true }, { tag: "sql" }]
// 🔴 Before: the type is still checked
// 🟢 After:  no error
legacySql<{ id: string }[]>`SELECT id FROM users`;
```
