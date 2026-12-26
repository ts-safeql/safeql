---
"@ts-safeql/eslint-plugin": patch
---

A column compared inside `NOT (...)` no longer keeps a `null` that can't happen, the same as without the `NOT`.

```ts
// before: { nickname: string | null }
// after:  { nickname: string }
sql`SELECT nickname FROM member WHERE NOT (nickname = 'al')`;
```
