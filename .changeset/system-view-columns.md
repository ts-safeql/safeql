---
"@ts-safeql/eslint-plugin": patch
---

Columns of PostgreSQL's own views, such as `pg_indexes` and `information_schema.columns`, are no longer all `| null`. A column is non-null when the view's definition shows it can't be null, as with your own views.

```ts
// before: { column_name: string | null; column_default: string | null }
// after:  { column_name: string; column_default: string | null }
sql`SELECT column_name, column_default FROM information_schema.columns`;
```
