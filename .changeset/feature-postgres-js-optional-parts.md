---
"@ts-safeql/plugin-postgres-js": minor
---

Check queries with optional parts, in every version they can have. A part can be chosen with `? :`, `&&`, `||` or `??`, and kept in a `const`. A query with more than 64 versions is checked one part at a time, without its result type if a part changes it. `maxQueryVersions` changes the limit.

```ts
// 🔴 Before: The type "PendingQuery<any>" has no corresponding PostgreSQL type
// 🟢 After:  column "nam" does not exist (when `name`)
sql<{ id: number }[]>`
  SELECT id FROM users ${name ? sql`WHERE nam = ${name}` : sql``}
`;
```
