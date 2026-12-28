---
"@ts-safeql/eslint-plugin": patch
---

Columns of PostgreSQL's own views, such as `pg_indexes` and `information_schema.columns`, are now `| null` only when they can be null, so you don't have to handle a null that never comes.

```ts
// before: { column_name: string | null; column_default: string | null }
// after:  { column_name: string; column_default: string | null }
sql`SELECT column_name, column_default FROM information_schema.columns`;
```
