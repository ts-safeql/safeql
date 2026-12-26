---
"@ts-safeql/plugin-typeorm": minor
"@ts-safeql/plugin-utils": minor
"@ts-safeql/eslint-plugin": minor
---

TypeORM projects can check their raw SQL with the new `@ts-safeql/plugin-typeorm`, against a database SafeQL builds from their TypeORM migrations, so there is no lint database to fill by hand. Point it at your data source file, and it runs your migrations offline, without connecting to your database.

```ts
// eslint.config.js: { connectionUrl: "postgres://…", plugins: [typeorm({ dataSource: "src/data-source.ts" })] }
dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE id = $1", [firstName]);
//                                                                 ~ operator does not exist: integer = text
```

It checks `query()` and the `sql` tag of data sources, entity managers, repositories and query runners.

Plugin authors can build the lint database with the new `buildDatabase` hook, and say what a wrapper such as `query()` returns with `onWrapper`.
