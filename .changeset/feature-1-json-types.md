---
"@ts-safeql/eslint-plugin": minor
---

Add types for more JSON that used to be `any`: columns with a [pg_jsonschema](https://github.com/supabase/pg_jsonschema) check, keys read with `->` or `->>`, objects merged with `||`, and JSON built from a function's rows. A plain `jsonb` column is still `any`.

```ts
// 🔴 Before: { name: any; id: string | null }
// 🟢 After:  { name: string; id: string }
sql`SELECT to_jsonb(m) -> 'name' AS name, to_jsonb(m) ->> 'id' AS id FROM member m`;
```
