---
"@ts-safeql/eslint-plugin": patch
"@ts-safeql/plugin-utils": patch
---

A plugin can now have SafeQL check only the SQL of a function call, without asking for a type annotation. Return `skipTypeAnnotations: true` from `resolveQuery`:

```ts
// 🔴 Before: Query is missing type annotation
// 🟢 After:  no error, and the SQL is still checked
db.run("all");
```

A plugin's own `typeCheck` now also runs when the function is generic, in place of SafeQL's check.
