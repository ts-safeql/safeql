---
"@ts-safeql/plugin-typeorm": minor
"@ts-safeql/plugin-utils": minor
"@ts-safeql/eslint-plugin": minor
---

TypeORM projects can check their raw SQL with the new `@ts-safeql/plugin-typeorm`.

```ts
// eslint.config.js: { databaseUrl: "postgres://…", plugins: [typeorm()] }
dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE id = $1", [firstName]);
//                                                                 ~ operator does not exist: integer = text
```

It checks `query()` and the `sql` tag of data sources, entity managers, repositories and query runners.
