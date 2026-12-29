---
"@ts-safeql/eslint-plugin": patch
---

Remove `| null` from more results that are never null: comparisons, `IN (SELECT ...)`, `NOT (...)`, `RETURNING`, many built-in functions, your own SQL functions and PostgreSQL's system views. `eslint --fix` updates your annotations, unless `enforceType` is `"suggest"`.

```ts
// 🔴 Before: { deleted_at: Date | null }
// 🟢 After:  { deleted_at: Date }
sql`UPDATE member SET deleted_at = now() WHERE id = ${id} RETURNING deleted_at`;
```

Credits: @abrahamguo (#777, #778), @CarlAllenn (#781), @agustin18 (#790, #791)
