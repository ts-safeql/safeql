# @ts-safeql/zod-annotator

## 6.2.0

### Patch Changes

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

- Updated dependencies [5886f20]
- Updated dependencies [2242840]
- Updated dependencies [77fef5e]
- Updated dependencies [34fe937]
- Updated dependencies [1219ba4]
- Updated dependencies [e4bbf51]
- Updated dependencies [2187e51]
  - @ts-safeql/plugin-utils@6.2.0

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

## 5.0.5

### Patch Changes

- 070ecf7: Support TypeScript 6. The `typescript` peer dependency now accepts `^5.0.0 || ^6.0.0`, so installing SafeQL alongside TypeScript 6 no longer reports an unmet peer.
- Updated dependencies [070ecf7]
  - @ts-safeql/plugin-utils@5.3.1

## 5.0.4

### Patch Changes

- Updated dependencies [09fcf97]
  - @ts-safeql/plugin-utils@5.3.0

## 5.0.3

### Patch Changes

- Updated dependencies [4aa9ca9]
  - @ts-safeql/plugin-utils@5.2.0

## 5.0.2

### Patch Changes

- 4568532: Publish the experimental Slonik plugin and tighten plugin resolution behavior.

  **`@ts-safeql/plugin-utils` (breaking for direct consumers of `PluginManager`):**

  - `resolveConnection`, `resolvePluginsSync`, `getCachedConnection`, and `evictPlugins` now require a `projectDir` argument so the plugin cache key is per-project.
  - `resolveConnection` is synchronous (it never did async work).

  **`@ts-safeql/eslint-plugin`:**

  - When multiple plugins are configured, `onTarget` resolves to the first plugin returning a non-`undefined` result instead of the last. This matches the documented "defer to the next plugin" contract.

- Updated dependencies [4568532]
  - @ts-safeql/plugin-utils@5.1.0

## 5.0.1

### Patch Changes

- 71d63b5: Fix TypeScript types failing to resolve in CommonJS projects.
- Updated dependencies [71d63b5]
  - @ts-safeql/plugin-utils@5.0.1

## 5.0.0

### Major Changes

- 00b9904: BREAKING: Add ESLint 10 support to SafeQL.

### Patch Changes

- Updated dependencies [00b9904]
- Updated dependencies [acd33af]
  - @ts-safeql/plugin-utils@5.0.0
