---
"@ts-safeql/eslint-plugin": patch
---

`IN (SELECT ...)`, `NOT IN (SELECT ...)`, and `ANY` or `ALL` over a subquery no longer add a `null` that can't happen, so you don't have to handle it or wrap the test in `COALESCE`.

```ts
// before: { id: number; leads: boolean | null }
// after:  { id: number; leads: boolean }
sql`SELECT m.id, m.id IN (SELECT t.lead_id FROM team t WHERE t.lead_id IS NOT NULL) AS leads FROM member m`;
```

The test stays nullable when the value or the subquery's column can be null.
