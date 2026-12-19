# @ts-safeql/plugin-postgres-js

## 6.1.0

### Patch Changes

- Updated dependencies [4ba0889]
  - @ts-safeql/plugin-utils@6.1.0

## 6.0.0

### Major Changes

- 5495b09: SafeQL v6 checks your queries with a new engine. Read the [release post](https://safeql.dev/blog/safeql-v6) for what changed and how to upgrade.

### Patch Changes

- Updated dependencies [5495b09]
  - @ts-safeql/plugin-utils@6.0.0

## 4.3.2

### Patch Changes

- 8eb170a: Fix TypeScript types failing to resolve in ESM projects.

## 4.3.1

### Patch Changes

- 8f15d09: Recognize clients typed as Postgres.js `ISql` (available since `postgres@3.4.9`). Tagged templates and helper calls on an `ISql`-typed client are now linted the same way as `Sql`, `TransactionSql`, and `ReservedSql`, instead of reporting the interpolated helper as an unsupported parameter type.

## 4.3.0

### Minor Changes

- d6dbf34: Add the experimental Postgres.js plugin (`@ts-safeql/plugin-postgres-js`).

  The plugin resolves Postgres.js queries and their dynamic helpers to the
  underlying SQL so SafeQL can type-check them. Supported helpers: `sql(...)` for
  identifiers, inserts, updates, and values; `sql.unsafe`; `sql.typed`; nested
  `sql` fragments; and transaction and reserved-connection tags.
