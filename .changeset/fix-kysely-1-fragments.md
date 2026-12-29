---
"@ts-safeql/plugin-kysely": patch
---

Fix false syntax errors for `sql` fragments in variables, helpers, `.set()` and `.values()`. The plugin now needs Kysely 0.28 or later.

```ts
// 🔴 Before: syntax error at or near "trim"
// 🟢 After:  no error
db.updateTable("person")
  .set({ name: sql`trim(${name})` })
  .execute();
```
