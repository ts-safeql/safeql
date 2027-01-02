# @ts-safeql/plugin-slonik

## 6.2.4

### Patch Changes

- @ts-safeql/plugin-utils@6.2.4
  - @ts-safeql/zod-annotator@6.2.4

## 6.2.3

### Patch Changes

- @ts-safeql/plugin-utils@6.2.3
  - @ts-safeql/zod-annotator@6.2.3

## 6.2.2

### Patch Changes

- Updated dependencies [9dd878e]
- Updated dependencies [ae2296f]
- Updated dependencies [321b51f]
  - @ts-safeql/plugin-utils@6.2.2
  - @ts-safeql/zod-annotator@6.2.2

## 6.2.1

### Patch Changes

- @ts-safeql/plugin-utils@6.2.1
  - @ts-safeql/zod-annotator@6.2.1

## 6.2.0

### Minor Changes

- 66977a6: Check queries with optional filters, lists and nested queries.

  ```ts
  // 🔴 Before: The type "BooleanExpressionSqlToken" has no corresponding PostgreSQL type
  // 🟢 After:  the query and its schema are checked
  sql.type(z.object({ id: z.number() }))`
    SELECT id FROM customer
    WHERE ${sql.and([name !== undefined && sql.fragment`name = ${name}`])}
  `;
  ```

- 66977a6: Check tags made with `createSqlTag()`, and schemas written with `zod/mini`. If your tag has its own `typeParsers`, describe them in `overrides.types`.

  ```ts
  const sql = createSqlTag({ typeAliases: { id: z.object({ id: z.number() }) } });

  // 🔴 Before: not checked
  // 🟢 After:  Zod schema does not match query result
  sql.typeAlias("id")`SELECT name FROM customer`;
  ```

### Patch Changes

- 66977a6: Accept correct schemas for enums, literals and `.transform()`, and keep checks such as `.max(200)` when a fix changes a schema.

  ```ts
  // 🔴 Before: reported
  // 🟢 After:  no error
  sql.type(z.object({ role: z.enum(["admin", "member"]) }))`SELECT role FROM person`;
  ```

- 66977a6: Fix the type of an array of an enum, which Slonik returns as text. If you registered your own parser for one, set `"_mood": "any"` in `overrides.types`, so your schema is accepted.

  ```ts
  // 🔴 Before: reported, an array was expected
  // 🟢 After:  no error
  sql.type(z.object({ moods: z.string() }))`SELECT moods FROM review`;
  ```

- 66977a6: Report a `string` for a `uuid` column in a `sql.fragment`, as outside a fragment. Use `sql.uuid(id)`.

  ```ts
  // 🔴 Before: no error
  // 🟢 After:  operator does not exist: uuid = text
  sql.type(z.object({ name: z.string() }))`
    SELECT name FROM customer ${sql.fragment`WHERE public_id = ${id}`}
  `;
  ```

- Updated dependencies [66977a6]
  - @ts-safeql/plugin-utils@6.2.0
  - @ts-safeql/zod-annotator@6.2.0

## 6.1.0

### Patch Changes

- Updated dependencies [4ba0889]
  - @ts-safeql/plugin-utils@6.1.0
  - @ts-safeql/zod-annotator@6.1.0

## 6.0.0

### Major Changes

- 5495b09: SafeQL v6 checks your queries with a new engine. Read the [release post](https://safeql.dev/blog/safeql-v6) for what changed and how to upgrade.

### Patch Changes

- Updated dependencies [5495b09]
  - @ts-safeql/plugin-utils@6.0.0
  - @ts-safeql/zod-annotator@6.0.0

## 4.4.0

### Minor Changes

- 7cee2fd: Support Slonik 49. The `slonik` peer dependency now accepts `^48.13.2 || ^49.0.0`.

### Patch Changes

- 8eb170a: Fix TypeScript types failing to resolve in ESM projects.

## 4.3.0

### Minor Changes

- 4568532: Publish the experimental Slonik plugin and tighten plugin resolution behavior.

  **`@ts-safeql/plugin-utils` (breaking for direct consumers of `PluginManager`):**

  - `resolveConnection`, `resolvePluginsSync`, `getCachedConnection`, and `evictPlugins` now require a `projectDir` argument so the plugin cache key is per-project.
  - `resolveConnection` is synchronous (it never did async work).

  **`@ts-safeql/eslint-plugin`:**

  - When multiple plugins are configured, `onTarget` resolves to the first plugin returning a non-`undefined` result instead of the last. This matches the documented "defer to the next plugin" contract.
