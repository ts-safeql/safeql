---
"@ts-safeql/eslint-plugin": minor
"@ts-safeql/plugin-postgres-js": minor
---

The result type of a Postgres.js query with an optional column is now checked. It is a union with a type for each version of the query:

```ts
sql<{ id: number }[] | { id: number; name: string }[]>`
  SELECT id ${full ? sql`, name` : sql``} FROM users
`;
```

You can also write it as one type with an optional field: `{ id: number; name?: string }[]`.
