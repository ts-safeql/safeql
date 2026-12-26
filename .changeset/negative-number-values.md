---
"@ts-safeql/eslint-plugin": patch
---

A negative number no longer breaks the query it is passed to. SafeQL used to report the correct query below, because PostgreSQL read `-1::text` as `-(1::text)`.

```ts
const delta = -1;
sql`SELECT id FROM users WHERE code = ${delta}::text`;
```
