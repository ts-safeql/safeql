# @ts-safeql/plugin-kysely

## 6.2.0

### Minor Changes

- 2242840: Kysely projects that use `CamelCasePlugin` can now have their builder chains checked. Set `camelCase: true`, and SafeQL names tables and columns the way the plugin does.

  ```ts
  // eslint.config.js: plugins: [kysely({ builder: true, camelCase: true })]

  db.selectFrom("person")
    .select(["firstName", sql<string>`upper(first_name)`.as("loudName")])
    .execute();
  ```

  The option also applies to raw `sql` queries and Kysely migrations. Without it, builder chains in these projects are still skipped.

### Patch Changes

- 4b46442: Arrays of enums in Kysely and Slonik projects, and `numeric[]` in Kysely projects, now have the type `node-postgres` returns, so code that passes lint no longer fails on real rows.

  ```ts
  // moods is a mood[] column, which node-postgres returns as "{sad,happy}"
  sql<{ moods: string }>`SELECT moods FROM review`;
  ```

  - An array of an enum is a `string` with Slonik and with Kysely's `PostgresDialect`.
  - `numeric[]` is `number[]` with Kysely's `PostgresDialect`.
  - If you use `pg` directly, set the new `"enum[]": "string"` key in `overrides.types`.
  - If you registered your own parser for an array of an enum, its queries are reported until you set that array's type in `overrides.types`, such as `"_mood": "Mood[]"`.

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

- Updated dependencies [5886f20]
- Updated dependencies [2242840]
- Updated dependencies [77fef5e]
- Updated dependencies [34fe937]
- Updated dependencies [1219ba4]
- Updated dependencies [e4bbf51]
- Updated dependencies [2187e51]
  - @ts-safeql/plugin-utils@6.2.0

## 6.1.0

### Minor Changes

- 4ba0889: Plugins no longer decide whether a type annotation matches the query. A query's `typeCheck` now returns a `type-annotation` result with the annotation's type and the query's type, and SafeQL compares them the same way it checks any other annotation. It replaces the `incorrect-type-annotation` result: plugin authors return the resolved types instead of the two strings. The Kysely plugin now accepts `any` in an embedded `sql<T>` annotation, like the rest of SafeQL.

### Patch Changes

- Updated dependencies [4ba0889]
  - @ts-safeql/plugin-utils@6.1.0

## 6.0.0

### Major Changes

- 5495b09: SafeQL v6 checks your queries with a new engine. Read the [release post](https://safeql.dev/blog/safeql-v6) for what changed and how to upgrade.

### Patch Changes

- Updated dependencies [5495b09]
  - @ts-safeql/plugin-utils@6.0.0

## 0.2.1

### Patch Changes

- 8eb170a: Fix TypeScript types failing to resolve in ESM projects.
- 7cee2fd: Run migrations with Kysely 0.29, which moved the migrator to `kysely/migration`. Kysely 0.27 and 0.28 continue to work.

## 0.2.0

### Minor Changes

- 09fcf97: Validate the `<T>` annotation on raw `sql` fragments embedded in Kysely query-builder chains.

  SafeQL now checks that annotation against the type the database returns and autofixes it on a mismatch. A selection like ``sql<number>`name || bio`.as("credit_line")`` whose column is `string` gets flagged; a ``.where(sql<number>`bio is not null`)`` condition gets corrected to `boolean`. Conditions accept both `SqlBool` and `boolean`, and fragments wrapped in parentheses or `as` are checked like bare ones.

## 0.1.0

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
