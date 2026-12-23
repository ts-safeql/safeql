---
"@ts-safeql/plugin-kysely": patch
"@ts-safeql/plugin-utils": patch
---

Kysely projects can keep `sql` fragments in variables, helpers and `.set()` or `.values()` without false syntax errors.

```ts
const hasBio = sql<SqlBool>`bio is not null`;

db.updateTable("person")
  .set({ name: sql`trim(${name})` })
  .where(hasBio);
```

- A query that includes a builder query or a fragment received as a parameter is skipped instead of reported.
- With `builder: true`, fragments in `.set()` and `.values()` are checked as part of their query, and a database kept in a variable after `.withSchema()` uses its schema.
- With `builder: true`, builder chains are skipped in projects that import `CamelCasePlugin`, which ends false reports such as `column "firstName" does not exist`.
- The plugin declares the Kysely versions it works with: 0.28 and later.
