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

- `sql.and`, `sql.or`, `sql.list`, `sql.join` and a query inside a query are checked as part of the query around them.
- A query is skipped, and no longer reported, when it takes its filter, list or inner query from elsewhere, such as a function parameter.
- Queries whose `sql.fragment` holds a plain value are checked too, so you may see new errors. A `string` is `text` there, as it already is in the query itself: `` sql.fragment`WHERE public_id = ${id}` `` on a `uuid` column reports `operator does not exist: uuid = text`. Write `${sql.uuid(id)}` or `${id}::uuid` instead.
