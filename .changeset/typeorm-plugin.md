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

A project with several databases gets each query checked against the one it belongs to. List a connection per database with the `names` your code uses for it, and SafeQL finds the database from the injected name, the entity or the variable. A billing query that reads a catalog table is an error, and the error says which database was used:

```ts
constructor(@InjectDataSource("billing") private readonly db: DataSource) {}
this.db.query("SELECT title FROM book");
// relation "book" does not exist. Checked against "billing": it is injected with "billing".
```

Plugin authors can build the lint database with the new `buildDatabase` hook, pick a query's connection with `chooseConnection`, and say what a wrapper such as `query()` returns with `onWrapper`.
