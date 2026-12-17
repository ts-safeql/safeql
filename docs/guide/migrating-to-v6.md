---
layout: doc
---

# Migrating to v6

SafeQL 6 infers types with a new engine. Most annotations stay valid. Run ESLint with `--fix` after upgrading and it rewrites the annotations that changed. This page lists each kind of change, so you can tell a correction from a bug in your query.

## Upgrade steps

1. Use Node.js 22.12 or later (`>=22.12.0`). Every `@ts-safeql` package now ships as ES modules only. An `eslint.config.cjs` keeps working, since these Node.js versions load ES modules with `require()`.
2. Remove `libpg-query` from your own dependencies. The plugin now reads SQL with its own parser, built from PostgreSQL's grammar.
3. Upgrade `@ts-safeql/eslint-plugin` and every other `@ts-safeql` package you use to the same version. From 6.0.0 all of them share one version number. A plugin that reads the TypeScript checker, as SafeQL's own plugins did before 6.0.0, needs the changes under [Plugin authors](#plugin-authors).
4. Run `eslint --fix` and review the changed annotations against the sections below.

The rule's options are unchanged. A plugin's `createConnection` keeps working: SafeQL turns off prepared statements on the connection it returns, so checking queries leaves no statements behind on the server. PostgreSQL 18 and 19 are supported. SafeQL reads SQL the way PostgreSQL 19 does, so the column alias `ignore` or `respect` needs `AS` on every version: write `SELECT 1 AS ignore`, not `SELECT 1 ignore`.

## Columns that are no longer nullable

SafeQL infers more columns as non-null:

- An interpolated value keeps its TypeScript type. With `flag: boolean`, `` sql`SELECT ${flag} AS flag` `` is `{ flag: boolean }`. A value typed `boolean | null` stays nullable.
- Under a plain `GROUP BY` every group has a row, so `array_agg(first_name)` is `string[]`. `max`, `sum` and other aggregates that skip nulls are non-null when the value they read is non-null.
- A comparison of non-null operands is non-null: `role = ${role}` and `created_at < now()` are `boolean`.
- A `LEFT JOIN` column stays non-null when a `WHERE` test drops the rows the join fills with `null`, or when the join follows a `NOT NULL` foreign key to the key it references.
- A column read through a subquery, `WITH` query, `VALUES` list or view keeps the nullability its definition proves. A materialized view is typed the same way, so run `REFRESH MATERIALIZED VIEW` after a change that makes a column it reads non-null.
- With `nullAsOptional`, only nullable columns are optional: `{ id: number; middle_name?: string | null }`.

## Columns that are now nullable

These columns can hold `null` at runtime, and SafeQL now types them as nullable:

- String functions over a nullable column, such as `lower(middle_name)`, and `first_name || NULL::text`.
- `LIKE`, `SIMILAR TO`, `NOT`, `AND` and `OR` over a nullable operand.
- Columns from the nullable side of an outer join when they are read through a nested join, a subquery, a `WITH` query or `*`.
- `nullif(...)`, `lower()` and `upper()` of a range, and `->>` on a constant `jsonb` value whose key may be missing.
- A scalar subquery around a set-returning function, such as `(SELECT generate_series(1, 2))`, and `unnest` of an array that holds `NULL`.
- The elements of `jsonb_agg(m)` over a `LEFT JOIN`: `({ id: number; ... } | null)[]`.
- Source columns in `MERGE ... RETURNING` under `WHEN NOT MATCHED BY SOURCE`.
- Operators and functions that an extension, a domain or your own schema defines, since their handling of `null` is unknown. `uuid_generate_v1()` and `uuid_generate_v4()` of `uuid-ossp` stay non-null.
- `NOT NULL` columns of foreign tables, since the foreign server doesn't enforce them, and a parent table's `NOT NULL` column when a child table dropped the constraint.

## Types that changed

SafeQL now types each value the way the database driver returns it:

- `money` and `bit` are `string`. In v5 they were `number` and `boolean`.
- `point` and the other geometric types, `xml`, `tsvector`, `tsquery`, ranges, multiranges, `reg*` types, `name`, `varbit` and the other types the driver returns as text are `string`. In v5 they were `unknown`.
- `oid` is `number`.
- A number or an array selected as it is, such as `` sql`SELECT ${id} AS id` ``, is `string`. The driver sends it without a type, so Postgres returns text. Write `${id}::int` to get a `number`.
- A parameter whose type Postgres cannot tell, such as the ones in `` sql`SELECT jsonb_build_object('id', ${id})` `` and `` sql`... WHERE ${name} IS NULL` ``, is now an error, because the query fails at run time. Add a cast, such as `${id}::int`. Prisma's raw queries are not affected, since Prisma 6 and earlier send the type.
- An array of anonymous records, such as `array_agg(ROW(id, first_name))`, is `string`, since the driver returns it as one string.
- A declared array column, such as `int[]`, is typed with one level (`number[]`), although Postgres lets it hold nested arrays. Expressions that build nested arrays, such as `ARRAY[[1, 2], [3, 4]]`, get one level per dimension.

A few types are more exact:

- `nullif(first_name, 'x')` is `string | null`.
- `UNION ALL` with a literal arm keeps the column's type: `SELECT first_name FROM member UNION ALL SELECT 'other'` is `string`.
- A recursive `WITH` counter that starts at `0` is `number`.
- `percentile_cont`, `string_agg` and `concat_ws` return their real types.
- Column alias lists, such as `AS x (b, a)`, rename the columns they list.

To keep a v5 type, set it in [`overrides.types`](/api/#connections-overrides-types-optional), for example `{ money: "number" }`. Every type listed above can be overridden.

## JSON values

Values inside `json` and `jsonb` are typed as the driver returns them:

- Dates and timestamps inside JSON are `string`: `jsonb_build_object('at', created_at)` is `{ at: string }`.
- `bigint`, `numeric`, `real` and `double precision` values inside JSON are `number`, although Postgres writes `NaN`, `Infinity` and `-Infinity` as strings there.
- JSON built in the query keeps its shape through subqueries, `WITH` queries and `*`, and a table row inside JSON is an object.
- `coalesce(<json object that may be null>, '{}')` keeps the object's keys and makes each one optional: `{ id?: number }`.
- A nullable `json` or `jsonb` column with no override is written `any`, since TypeScript reads `any | null` as `any`.

## Transforms and overrides

- A pair in [`transform`](/api/#connections-targets-transform-optional) now matches a union as the error message prints it, such as `string | null`. v5 matched only a copy with the members sorted, such as `null | string`. Patterns written for that order keep working.
- A template fills every `{type}` it holds. v5 filled only the first one.
- Overrides for dates, `bigint` and `numeric` no longer apply to values inside JSON built in the query, since the driver returns those as plain strings and numbers.
- An override for a built-in type, such as `int4`, no longer applies to a type of the same name in your own schema.

## Libraries

postgres.js, slonik and Kysely queries are found and checked as before. Upgrade their plugins with the rest of SafeQL. A slonik query that embeds a `sql.fragment` holding `sql.json()` was skipped in v5 and is now checked, so it may report errors v5 missed. Schemas in `sql.type()` are now checked against what Slonik returns, so `count(*)` is `z.bigint()` and a `timestamptz` is `z.number()`.

`@ts-safeql/generate` is no longer part of SafeQL and gets no more releases. The ESLint rule doesn't need it.

## Plugin authors

Plugin hooks no longer receive the TypeScript checker, so a future TypeScript release needs no change to your plugin.

- `checker`, `parser`, `tsNode` and `tsType` are gone from every hook context. Ask type questions through `context.types`, which takes ESLint nodes: `types.getTypeText(node)`, `types.isImportedFrom({ node: identifier, moduleName: "my-lib" })`, `types.resolveInitializer(identifier)` and so on. [The Plugin API](/guide/plugins#onexpression) lists them all.
- `ExpressionContext.tsTypeText` is now `typeText`.
- `resolveQuery` receives the query's `node` in place of `tsNode`, `tsType` and `tsTypeText`. Call `types.getTypeText(node)` for the type text.
- If you still need the checker, read `context.unstable_typescript`. It holds `{ checker, tsNode }`, or `null` when SafeQL runs on anything but TypeScript 5 or 6. When it is `null`, return `undefined` from `onTarget` and `onExpression`, and `"skip"` from `resolveQuery`.

Hook names, `definePlugin`, `PluginResolvedTarget` and `PluginTestDriver` are unchanged.
