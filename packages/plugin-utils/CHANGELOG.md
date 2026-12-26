# @ts-safeql/plugin-utils

## 6.2.0

### Minor Changes

- 5886f20: Postgres.js queries that choose a fragment with `? :`, such as an optional filter, are now checked. Before, they were reported as invalid.

  ```ts
  sql<{ id: number }[]>`
    SELECT id FROM users ${name ? sql`WHERE name = ${name}` : sql``}
  `;
  ```

  SafeQL checks every version the query can have. An error in only some of them says when it happens: ``column "nam" does not exist (when `name`)``.

  Plugins can set `checksChoices: true` to get the same.

- 2242840: Kysely projects that use `CamelCasePlugin` can now have their builder chains checked. Set `camelCase: true`, and SafeQL names tables and columns the way the plugin does.

  ```ts
  // eslint.config.js: plugins: [kysely({ builder: true, camelCase: true })]

  db.selectFrom("person")
    .select(["firstName", sql<string>`upper(first_name)`.as("loudName")])
    .execute();
  ```

  The option also applies to raw `sql` queries and Kysely migrations. Without it, builder chains in these projects are still skipped.

- 1219ba4: A `null` that a Postgres.js fragment writes to a `NOT NULL` column is now reported, as it already was outside a fragment:

  ```ts
  sql`UPDATE users SET ${sql`name = ${name}`} WHERE id = ${id}`; // name: string | null
  ```

  Other errors in a fragment point to the exact place in it. A result type that lists a `null` the query never returns is reported too, as in ``sql`coalesce(email, ${"none"})` ``.

  Plugins can return a nested template as `template` from `onExpression` to get the same.

### Patch Changes

- 77fef5e: Kysely projects can keep `sql` fragments in variables, helpers and `.set()` or `.values()` without false syntax errors.

  ```ts
  const hasBio = sql<SqlBool>`bio is not null`;

  db.updateTable("person")
    .set({ name: sql`trim(${name})` })
    .where(hasBio)
    .execute();
  ```

  A query that includes a builder query, a fragment received as a parameter or a list filled at runtime is skipped instead of reported. With `builder: true`, fragments in `.set()` and `.values()` are checked as part of their query, and builder chains are skipped in projects that import `CamelCasePlugin`, which ends false reports such as `column "firstName" does not exist`. The plugin needs Kysely 0.28 or later.

- 34fe937: Writing a value that can be `null` into a `NOT NULL` column is now also an error in your editor when it goes through a Postgres.js or Kysely helper, instead of a failure when the query runs.

  ```ts
  function addMember(name: string | null) {
    // null value in column "name" of relation "member" violates not-null constraint
    return sql`INSERT INTO member ${sql({ name })}`;
  }
  ```

  This covers rows written inside `sql(...)` with Postgres.js, and `sql.val(value)` and values inside nested `sql` fragments with Kysely.

- e4bbf51: Queries on a tag you make with Slonik's `createSqlTag()` are now checked, so a wrong column or schema is an error in your editor instead of a failure when the query runs.

  ```ts
  export const sql = createSqlTag({
    typeAliases: { id: z.object({ id: z.number() }) },
  });

  // before: not checked
  // now: Zod schema does not match query result. Expected: z.object({ name: z.string() })
  sql.typeAlias("id")`SELECT name FROM customer`;
  ```

  Schemas written with `zod/mini` are checked as well, and fixes to them use its style, such as `z.nullable(z.string())`. If you give a tag its own `typeParsers`, describe them with `overrides.types`, as you do for a pool.

- 2187e51: Slonik queries built from optional filters, lists and other queries are now checked, instead of being reported as invalid or skipped.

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

## 6.1.0

### Minor Changes

- 4ba0889: Plugins no longer decide whether a type annotation matches the query. A query's `typeCheck` now returns a `type-annotation` result with the annotation's type and the query's type, and SafeQL compares them the same way it checks any other annotation. It replaces the `incorrect-type-annotation` result: plugin authors return the resolved types instead of the two strings. The Kysely plugin now accepts `any` in an embedded `sql<T>` annotation, like the rest of SafeQL.

## 6.0.0

### Major Changes

- 5495b09: SafeQL v6 checks your queries with a new engine. Read the [release post](https://safeql.dev/blog/safeql-v6) for what changed and how to upgrade.

## 5.3.1

### Patch Changes

- 070ecf7: Support TypeScript 6. The `typescript` peer dependency now accepts `^5.0.0 || ^6.0.0`, so installing SafeQL alongside TypeScript 6 no longer reports an unmet peer.

## 5.3.0

### Minor Changes

- 09fcf97: Validate the `<T>` annotation on raw `sql` fragments embedded in Kysely query-builder chains.

  SafeQL now checks that annotation against the type the database returns and autofixes it on a mismatch. A selection like ``sql<number>`name || bio`.as("credit_line")`` whose column is `string` gets flagged; a ``.where(sql<number>`bio is not null`)`` condition gets corrected to `boolean`. Conditions accept both `SqlBool` and `boolean`, and fragments wrapped in parentheses or `as` are checked like bare ones.

## 5.2.0

### Minor Changes

- 4aa9ca9: Add `@ts-safeql/plugin-kysely`, a first-class Kysely integration for SafeQL.

  The plugin validates Kysely raw `sql` templates and, when `kysely({ builder: true })` is enabled,
  raw SQL fragments inside Kysely query-builder chains. Pure Kysely builder queries stay covered by
  Kysely's own types; SafeQL focuses on the raw SQL it can reconstruct statically.

  Kysely TypeScript migrations can now build the shadow database used during validation, so SafeQL
  checks your queries against the schema your migrations actually produce — no separate database
  setup required.

  The shared plugin API now supports custom migration runners and non-template query resolution.
  Those hooks keep the ESLint rule generic while letting plugins teach SafeQL how each SQL library
  represents queries.

## 5.1.0

### Minor Changes

- 4568532: Publish the experimental Slonik plugin and tighten plugin resolution behavior.

  **`@ts-safeql/plugin-utils` (breaking for direct consumers of `PluginManager`):**

  - `resolveConnection`, `resolvePluginsSync`, `getCachedConnection`, and `evictPlugins` now require a `projectDir` argument so the plugin cache key is per-project.
  - `resolveConnection` is synchronous (it never did async work).

  **`@ts-safeql/eslint-plugin`:**

  - When multiple plugins are configured, `onTarget` resolves to the first plugin returning a non-`undefined` result instead of the last. This matches the documented "defer to the next plugin" contract.

## 5.0.1

### Patch Changes

- 71d63b5: Fix TypeScript types failing to resolve in CommonJS projects.

## 5.0.0

### Major Changes

- 00b9904: BREAKING: Add ESLint 10 support to SafeQL.

### Minor Changes

- acd33af: Add experimental plugin API and AWS auth plugin

  - Experimental plugin system for extending SafeQL with custom behavior
  - First official plugin: `@ts-safeql/plugin-auth-aws` for AWS RDS IAM authentication
