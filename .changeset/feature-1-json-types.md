---
"@ts-safeql/eslint-plugin": minor
---

Add types for more JSON that used to be `any`: columns with a [pg_jsonschema](https://github.com/supabase/pg_jsonschema) check, keys read with `->` or `->>`, objects merged with `||`, and JSON built from a function's rows. A plain `jsonb` column is still `any`. An annotation that differs from the schema is now reported; to keep your own type, set it in `overrides.columns`.

```ts
// 🔴 Before: { name: any; id: string | null }
// 🟢 After:  { name: string; id: string }
sql`SELECT to_jsonb(m) -> 'name' AS name, to_jsonb(m) ->> 'id' AS id FROM member m`;
```
