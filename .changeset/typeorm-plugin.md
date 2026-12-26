---
"@ts-safeql/plugin-typeorm": minor
"@ts-safeql/plugin-utils": minor
"@ts-safeql/eslint-plugin": minor
---

TypeORM projects can check their raw SQL with the new `@ts-safeql/plugin-typeorm`.

```ts
// eslint.config.js: { databaseUrl: "postgres://…", plugins: [typeorm()] }
dataSource.query<{ id: string }[]>("SELECT id FROM member");
// id is a number
```

It checks `query()` of data sources, entity managers, repositories and query runners.
