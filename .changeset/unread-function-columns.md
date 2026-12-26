---
"@ts-safeql/eslint-plugin": patch
---

An outer join to a PL/pgSQL, extension or built-in function that returns several columns no longer makes your table's `NOT NULL` columns nullable in `SELECT *`, so you don't have to handle a `null` that can't happen. The same goes for a subquery or CTE with such a join inside.

```ts
// before: { id: number | null; name: string | null; currency: string | null; rate: string | null }
// after:  { id: number; name: string; currency: string | null; rate: string | null }
sql`SELECT m.*, r.* FROM member m LEFT JOIN current_rate(m.id) r ON true`;
```

It also fixes a few columns that were typed non-null and could be `null`: the source's columns in `MERGE ... WHEN NOT MATCHED BY SOURCE ... RETURNING *` when the source calls such a function, and `old` and `new` columns read next to one on PostgreSQL 18.
