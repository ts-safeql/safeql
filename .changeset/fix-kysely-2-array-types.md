---
"@ts-safeql/plugin-kysely": patch
---

Fix the types of arrays with `PostgresDialect`, so they match what `node-postgres` returns. An array of an enum is a `string`, and `numeric[]` is `number[]`.

```ts
// 🔴 Before: { moods: ("sad" | "happy")[] }
// 🟢 After:  { moods: string }
sql`SELECT moods FROM review`;
```
