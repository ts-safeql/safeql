---
"@ts-safeql/plugin-slonik": minor
---

Check queries with optional filters, lists and nested queries.

```ts
// 🔴 Before: The type "BooleanExpressionSqlToken" has no corresponding PostgreSQL type
// 🟢 After:  the query and its schema are checked
sql.type(z.object({ id: z.number() }))`
  SELECT id FROM customer
  WHERE ${sql.and([name !== undefined && sql.fragment`name = ${name}`])}
`;
```
