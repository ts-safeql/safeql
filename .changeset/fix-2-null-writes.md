---
"@ts-safeql/eslint-plugin": patch
---

Report a value that can be `null` when it is written to a `NOT NULL` column. This also works with `sql({ name })` in Postgres.js, and with `sql.val(name)` and nested `sql` fragments in Kysely.

```ts
// name: string | null
// 🔴 Before: no error
// 🟢 After:  null value in column "name" of relation "member" violates not-null constraint
sql`INSERT INTO member (name) VALUES (${name})`;
```
