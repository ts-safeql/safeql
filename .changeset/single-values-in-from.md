---
"@ts-safeql/eslint-plugin": patch
---

`COALESCE`, `GREATEST`, `LEAST` and `CAST` in `FROM` no longer add a `null` that can't happen.

```ts
// before: { shown: string | null }
// after:  { shown: string }
sql`SELECT shown FROM member m, coalesce(m.nickname, m.name) AS shown`;
```

The same goes for `ROWS FROM (...)` when every function in it returns one value.
