---
"@ts-safeql/eslint-plugin": minor
"@ts-safeql/plugin-postgres-js": minor
"@ts-safeql/plugin-utils": minor
---

Postgres.js queries that choose a fragment with `? :`, such as an optional filter, are now checked. Before, they were reported as invalid.

```ts
sql<{ id: number }[]>`
  SELECT id FROM users ${name ? sql`WHERE name = ${name}` : sql``}
`;
```

SafeQL checks every version the query can have. An error in only some of them says when it happens: ``column "nam" does not exist (when `name`)``.

Plugins can set `checksChoices: true` to get the same.
