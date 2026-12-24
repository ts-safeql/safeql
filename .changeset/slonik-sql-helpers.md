---
"@ts-safeql/eslint-plugin": patch
"@ts-safeql/plugin-slonik": patch
"@ts-safeql/plugin-utils": patch
---

Slonik queries built from optional filters, lists and other queries are now checked, instead of being reported as invalid or skipped.

```ts
// before: The type "BooleanExpressionSqlToken" has no corresponding PostgreSQL type
// now: the query and its schema are checked
sql.type(z.object({ id: z.number() }))`
  SELECT id FROM customer
  WHERE ${sql.and([name !== undefined && sql.fragment`name = ${name}`])}
`;
```

The same goes for `sql.or`, `sql.list`, `sql.join` and a query inside a query. A query whose filter or list comes from elsewhere, such as a function parameter, is skipped instead of reported.

Queries with a plain value inside a `sql.fragment` are now checked as well, so you may see new errors. A value whose type differs from its column's, such as a `string` for a `uuid` column, is reported as it already is outside a fragment, and so are the query's Zod schema and null values. Use a helper or a cast: `${sql.uuid(id)}` or `${id}::uuid`.
