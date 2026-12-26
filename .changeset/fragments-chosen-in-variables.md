---
"@ts-safeql/eslint-plugin": minor
"@ts-safeql/plugin-postgres-js": minor
---

A Postgres.js fragment that you choose before the query and keep in a `const` is now checked in every version, also when it is imported from another file:

```ts
const where = name ? sql`WHERE name = ${name}` : sql``;
sql<{ id: number }[]>`SELECT id FROM users ${where}`;
```

An error in the fragment is reported where the query uses it. A condition can be in a `const` too, such as `const isNamed = name !== undefined`.
