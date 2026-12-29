---
"@ts-safeql/eslint-plugin": patch
---

Accept a `string` for a `uuid`, `bigint` or `numeric` column. With Prisma and Slonik, a `string` for a `uuid` is still an error. To accept only your own type, such as a branded id, set it in `overrides.types`.

```ts
// id: string
// 🔴 Before: operator does not exist: uuid = text
// 🟢 After:  no error
sql`SELECT name FROM member WHERE public_id = ${id}`;
```
