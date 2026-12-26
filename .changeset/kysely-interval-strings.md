---
"@ts-safeql/plugin-kysely": patch
"@ts-safeql/plugin-utils": patch
---

With Kysely's `PostgresDialect`, a plain `string` is now accepted for an `interval`, so you can write `"1 day"` without a cast.

```ts
const find = (stay: string) => sql`SELECT id FROM place WHERE stay = ${stay}`;
// before: operator does not exist: interval = text
```
