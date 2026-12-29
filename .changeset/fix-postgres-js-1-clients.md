---
"@ts-safeql/plugin-postgres-js": patch
---

Check queries on a client that is a property, such as `this.sql`, or whose type extends `Sql`.

```ts
// context: { db: Sql }
// 🔴 Before: not checked
// 🟢 After:  column "nme" does not exist
context.db`SELECT nme FROM member`;
```

Credits: @abrahamguo (#819, #918)
