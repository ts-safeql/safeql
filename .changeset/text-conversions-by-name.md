---
"@ts-safeql/eslint-plugin": patch
---

Calling a type name such as `date()` or `text()` to convert text, a literal or any other value no longer adds a `null` that can't happen, so you don't have to rewrite it as a cast.

```ts
// before: { first_day: Date | null; code: string | null }
// after:  { first_day: Date; code: string }
sql`SELECT date('2024-01-01') AS first_day, text(id) AS code FROM member`;
```

A nullable column is also non-null when `WHERE` compares its converted value.
