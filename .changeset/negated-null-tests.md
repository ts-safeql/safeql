---
"@ts-safeql/eslint-plugin": patch
---

A column checked with `NOT (x IS NULL)` or `x IS DISTINCT FROM NULL` no longer keeps a `null` that can't happen, the same as with `x IS NOT NULL`.

```ts
// before: { nickname: string | null }
// after:  { nickname: string }
sql`SELECT nickname FROM member WHERE NOT (nickname IS NULL)`;
```
