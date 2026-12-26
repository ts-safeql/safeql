---
"@ts-safeql/eslint-plugin": patch
---

Converting a column with a function such as `date()` or `int4()` no longer adds a `null` that can't happen, so it gives the same type as the cast.

```ts
// before: { day: Date | null; members: string }
// after:  { day: Date; members: string }
sql`SELECT date(created_at) AS day, count(*) AS members FROM member GROUP BY date(created_at)`;
```

`xmlconcat()` of a `NOT NULL` column is also non-null.
