---
"@ts-safeql/eslint-plugin": minor
"@ts-safeql/plugin-postgres-js": minor
"@ts-safeql/plugin-utils": minor
---

A `null` that a Postgres.js fragment writes to a `NOT NULL` column is now reported, as it already was outside a fragment:

```ts
sql`UPDATE users SET ${sql`name = ${name}`} WHERE id = ${id}`; // name: string | null
```

Other errors in a fragment point to the exact place in it. A result type that lists a `null` the query never returns is reported too, as in ``sql`coalesce(email, ${"none"})` ``.

Plugins can return a nested template as `template` from `onExpression` to get the same.
