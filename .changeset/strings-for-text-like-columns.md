---
"@ts-safeql/eslint-plugin": patch
---

A plain `string` is now accepted for a `uuid`, `bigint`, `numeric` or any other column SafeQL types as `string`, so you can pass an id you just read back to a query without a cast.

```ts
const find = (id: string) => sql`SELECT name FROM member WHERE public_id = ${id}`;
// before: operator does not exist: uuid = text
```

If your code has its own type for ids, name it in the overrides and only that type is accepted:

```ts
const connection = { databaseUrl, overrides: { types: { uuid: "Uuid" } } };
```

A string for an `integer`, a `date` or an enum is still an error. So is a string for a `uuid` with Prisma, which sends it as text, and with Slonik, which has `sql.uuid()`.
