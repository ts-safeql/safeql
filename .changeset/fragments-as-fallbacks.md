---
"@ts-safeql/eslint-plugin": minor
"@ts-safeql/plugin-postgres-js": minor
---

Postgres.js queries that choose a fragment with `&&`, `||` or `??` are now checked in every version, as with `? :`:

```ts
sql`INSERT INTO users (name, role) VALUES (${name}, ${role ?? sql`DEFAULT`})`;
```

A value helper that may be left out works too, such as `${tags ? sql.array(tags) : null}`.
