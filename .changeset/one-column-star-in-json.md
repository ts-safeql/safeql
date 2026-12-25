---
"@ts-safeql/eslint-plugin": patch
---

A subquery that selects `*` from a single column now has that column's type inside JSON, so the type matches the value you get back.

```ts
// before: { stats: { latest: { id: number } | null } }
// after:  { stats: { latest: number | null } }
sql`
  WITH latest AS (SELECT id FROM item ORDER BY id DESC LIMIT 1)
  SELECT jsonb_build_object('latest', (SELECT * FROM latest)) AS stats
`;
```

The same goes for the items of `ARRAY(SELECT t.* ...)`.
