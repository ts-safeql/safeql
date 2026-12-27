---
"@ts-safeql/plugin-typeorm": minor
---

SafeQL now supports TypeORM. The new `@ts-safeql/plugin-typeorm` checks the raw SQL you run with `query()` and the `sql` tag, without any `targets`:

```ts
dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE id = $1", [name]);
// operator does not exist: integer = text
```

It can also build the database from your TypeORM migration classes, so you don't need a migrated database to lint. See [the docs](https://safeql.dev/compatibility/typeorm.html).
