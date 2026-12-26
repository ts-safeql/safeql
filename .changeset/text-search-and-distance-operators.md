---
"@ts-safeql/eslint-plugin": patch
---

Text search matches and distances no longer add a `null` that can't happen, so you don't have to handle it.

```ts
// before: { matches: boolean | null }
// after:  { matches: boolean }
sql`SELECT search @@ to_tsquery('english', 'cat') AS matches FROM note`;
```

The same goes for `<->` between points, `^@` on text, `-|-`, `&<` and `&>` on ranges, and `<<=` and `>>=` on network addresses. A nullable column is also non-null when `WHERE` requires it to match.
