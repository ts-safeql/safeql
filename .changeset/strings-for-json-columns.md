---
"@ts-safeql/plugin-kysely": patch
---

In Kysely projects that use `PostgresDialect`, a string is now accepted for a `json` or `jsonb` column, so you can send `JSON.stringify(value)`. Before, it was reported although the query works.

```ts
sql`UPDATE users SET settings = ${JSON.stringify(settings)}`;
```
