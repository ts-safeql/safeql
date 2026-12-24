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
- A query is skipped, and no longer reported, when it takes its filter, list or inner query from elsewhere, such as a function parameter or a variable that can be reassigned. A `BinarySqlToken` parameter is no longer reported either.
- Queries whose `sql.fragment` holds a plain value are checked too, so you may see new errors. Any value whose type differs from its column's is reported, as it already is in the query itself: a `string` against a `uuid`, enum, `date` or `timestamptz` column, a `number` against `text`, an `any` against `int`. A value of two types, such as `string | number`, reports that union types must result in the same PostgreSQL type. The query's Zod schema and null values are checked too, as they are without a fragment. Use a helper or a cast, such as `${sql.uuid(id)}` or `${id}::uuid`.
