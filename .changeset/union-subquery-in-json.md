---
"@ts-safeql/eslint-plugin": patch
---

A `UNION`, `INTERSECT`, `EXCEPT` or `VALUES` subquery inside JSON now has a type instead of `any`, so mistakes in how you use its value show up in your editor.

```ts
// before: { names: any }
// after:  { names: string[] }
sql`SELECT to_jsonb(ARRAY(SELECT title FROM item UNION ALL SELECT label FROM tag)) AS names`;
```

A `UNION` with a plain `NULL` also keeps the type of the other side inside JSON.
