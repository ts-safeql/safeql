---
"@ts-safeql/eslint-plugin": minor
"@ts-safeql/plugin-postgres-js": minor
---

A Postgres.js query with many optional fragments, such as a search with ten filters, is now checked. It was skipped when it had more than 64 versions.

SafeQL then changes one fragment at a time. It doesn't check the result type when one of the fragments changes it. Set `maxQueryVersions` on the connection to change the limit, or write it in one query:

```ts
sql`
  -- @safeql maxQueryVersions=256
  SELECT id FROM users ${name ? sql`WHERE name = ${name}` : sql``}
`;
```

`0` skips queries that choose between fragments.
