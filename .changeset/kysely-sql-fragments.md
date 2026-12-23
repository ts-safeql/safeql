---
"@ts-safeql/plugin-kysely": patch
"@ts-safeql/plugin-utils": patch
---

Kysely projects can keep `sql` fragments in variables, helpers and `.set()` or `.values()` without false syntax errors.

```ts
const hasBio = sql<SqlBool>`bio is not null`;

db.updateTable("person")
  .set({ name: sql`trim(${name})` })
  .where(hasBio)
  .execute();
```

A query that includes a builder query, a fragment received as a parameter or a list filled at runtime is skipped instead of reported. With `builder: true`, fragments in `.set()` and `.values()` are checked as part of their query, and builder chains are skipped in projects that import `CamelCasePlugin`, which ends false reports such as `column "firstName" does not exist`. The plugin needs Kysely 0.28 or later.
