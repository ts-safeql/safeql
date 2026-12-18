---
"@ts-safeql/plugin-kysely": major
---

A `migrationsDir` that doesn't exist now fails with an error, as the built-in `.sql` runner does.

`point`, `circle` and `interval` columns now have the types `pg` returns when your project creates its database with `PostgresDialect`, such as `{ x: number; y: number }` for `point`. With another dialect they are `string`. In 5.x, `point` and `circle` were `unknown` and `interval` was `string`.
