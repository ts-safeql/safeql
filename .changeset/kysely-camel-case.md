---
"@ts-safeql/plugin-kysely": minor
"@ts-safeql/plugin-utils": minor
"@ts-safeql/eslint-plugin": minor
---

Kysely projects that use `CamelCasePlugin` can have their builder chains checked: set `camelCase: true`.

```ts
// eslint.config.js: plugins: [kysely({ builder: true, camelCase: true })]

db.selectFrom("person")
  .select(["firstName", sql<string>`upper(first_name)`.as("loudName")])
  .execute();
```

The option also covers raw `sql` queries and Kysely migrations. Without it, builder chains in these projects are still skipped.
