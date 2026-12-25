---
"@ts-safeql/eslint-plugin": patch
---

A nullable column is non-null in `RETURNING` when the statement itself sets it to a value that can't be null, so you don't have to handle a `null` that can't come back.

```ts
// before: { deleted_at: Date | null }
// after:  { deleted_at: Date }
sql`UPDATE member SET deleted_at = now() WHERE id = ${id} RETURNING deleted_at`;
```

This covers `INSERT`, `UPDATE` and `ON CONFLICT DO UPDATE`, and `WITH` queries that read their rows.
