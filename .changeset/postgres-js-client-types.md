---
"@ts-safeql/eslint-plugin": patch
"@ts-safeql/plugin-postgres-js": patch
"@ts-safeql/plugin-utils": patch
---

Queries on a Postgres.js client that is a property, or whose type adds to `Sql`, are now checked, so a wrong column is an error in your editor instead of a failure when the query runs.

```ts
function listMembers(context: { db: Sql }) {
  // before: not checked
  // now: column "nme" does not exist
  return context.db`SELECT nme FROM member`;
}
```

This covers types such as `Sql & { tenant: string }`, `Sql | TransactionSql` and an interface that extends `Sql`. Helpers such as `this.sql("name")` no longer report a type without a PostgreSQL equivalent. The autofix for a missing type now also works on a client in parentheses, such as `(tx ?? sql)`.
