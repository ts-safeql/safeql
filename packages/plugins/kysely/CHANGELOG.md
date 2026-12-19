# @ts-safeql/plugin-kysely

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
