---
"@ts-safeql/plugin-typeorm": minor
---

SafeQL now supports TypeORM. The new `@ts-safeql/plugin-typeorm` checks the raw SQL you run with `query()` and the `sql` tag, without any `targets`:

```ts
dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE id = $1", [name]);
// operator does not exist: integer = text
```

Name the file that exports your `DataSource`, and it checks your query builder chains too:

```ts
// typeorm({ dataSource: "src/data-source.ts" })
members.createQueryBuilder("m").where("m.age > 18").getMany();
// column m.age does not exist
```

It can also build the database from your TypeORM migration classes, so you don't need a migrated database to lint. See [the docs](https://safeql.dev/compatibility/typeorm.html).
