---
"@ts-safeql/eslint-plugin": patch
---

Comparing `citext` columns no longer adds a `null` that can't happen, so you don't have to handle it or cast to `text`.

```ts
// before: { match: boolean | null }
// after:  { match: boolean }
sql`SELECT email = 'ann@example.com' AS match FROM member`;
```

A nullable `citext` column is also non-null when `WHERE` or an inner join requires it to match.
