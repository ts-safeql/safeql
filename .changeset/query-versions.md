---
"@ts-safeql/eslint-plugin": minor
"@ts-safeql/plugin-postgres-js": minor
"@ts-safeql/plugin-slonik": minor
"@ts-safeql/plugin-utils": minor
---

Postgres.js and Slonik queries that choose between fragments are now checked. Before, Postgres.js ones were reported as invalid and Slonik ones were skipped. SafeQL checks every version the query can have:

```ts
sql<{ id: number }[] | { id: number; name: string }[]>`
  SELECT id ${full ? sql`, name` : sql``} FROM users
`;
```

An error in only some versions says when it happens: ``column "nam" does not exist (when `full`)``. The new `maxQueryVersions` setting limits how many versions of one query are checked.

Plain values inside a nested Postgres.js fragment are now typed too, so you may see new errors for them, such as a null written to a `NOT NULL` column.
