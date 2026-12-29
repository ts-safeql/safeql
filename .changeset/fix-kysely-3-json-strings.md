---
"@ts-safeql/plugin-kysely": patch
---

Accept a `string` for a `json` or `jsonb` column with `PostgresDialect`.

```ts
// 🔴 Before: column "settings" is of type jsonb but expression is of type text
// 🟢 After:  no error
sql`UPDATE users SET settings = ${JSON.stringify(settings)}`;
```
