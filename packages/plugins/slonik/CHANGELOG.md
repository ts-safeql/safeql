# @ts-safeql/plugin-slonik

## 6.2.0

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

- eae7319: Correct Zod schemas in Slonik queries are no longer reported, and a fix keeps the parts of your schema that were right.

  ```ts
  // role is an enum column, bio can be null
  sql.type(
    z.object({ role: z.enum(["admin", "member"]), bio: z.string().max(200) }),
  )`SELECT role, bio FROM person`;

  // before: role was reported whatever you wrote, and the fix dropped .max(200)
  // now: role is accepted, and the fix only adds .nullable() after .max(200)
  ```

  Literal and nullable boolean columns and `.transform()` schemas are accepted too, range columns accept the object Slonik returns, and `sql.prepared` schemas are checked like `sql.type`. When a fix would have to drop a check, a custom message, a comment or a shared schema, SafeQL reports the mismatch and leaves the code to you.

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

- Updated dependencies [5886f20]
- Updated dependencies [2242840]
- Updated dependencies [77fef5e]
- Updated dependencies [34fe937]
- Updated dependencies [1219ba4]
- Updated dependencies [e4bbf51]
- Updated dependencies [eae7319]
- Updated dependencies [2187e51]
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
