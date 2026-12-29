---
"@ts-safeql/eslint-plugin": patch
---

Fix the type of an array of a domain. The `postgres` driver returns its elements as text. To get numbers, cast it: `ratings::int[]`.

```ts
// CREATE DOMAIN rating AS int
// 🔴 Before: { ratings: number[] }
// 🟢 After:  { ratings: string[] }
sql`SELECT ratings FROM member`;
```
