---
"@ts-safeql/plugin-slonik": patch
---

Report a `string` for a `uuid` column in a `sql.fragment`, as outside a fragment. Use `sql.uuid(id)`.

```ts
// 🔴 Before: no error
// 🟢 After:  operator does not exist: uuid = text
sql.type(z.object({ name: z.string() }))`
  SELECT name FROM customer ${sql.fragment`WHERE public_id = ${id}`}
`;
```
