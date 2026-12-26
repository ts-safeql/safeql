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

SafeQL also reads which values in a nested Postgres.js fragment can be null. You may see new errors for a null written to a `NOT NULL` column, or for a type that lists a `null` the query never returns, as in ``sql`coalesce(email, ${"none"})` ``.
