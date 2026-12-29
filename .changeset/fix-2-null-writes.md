---
"@ts-safeql/eslint-plugin": patch
---

Report a value that can be `null` when it is written to a `NOT NULL` column. This also works with the insert and update helpers of Postgres.js and Kysely.

```ts
// name: string | null
// 🔴 Before: no error
// 🟢 After:  null value in column "name" of relation "member" violates not-null constraint
sql`INSERT INTO member (name) VALUES (${name})`;
```
