# @ts-safeql/plugin-utils

## 6.2.4

No changes in this release.

## 6.2.3

No changes in this release.

## 6.2.2

### Patch Changes

- 9dd878e: A plugin can now pass any TypeScript node to `findExpression`, without a cast. It returns `null` when the node isn't an expression:

  ```ts
  // 🔴 Before: Argument of type 'Node' is not assignable to parameter of type 'Expression'
  // 🟢 After:  no error
  findExpression(tsNode.parent);
  ```

- ae2296f: A plugin can now have SafeQL check only the SQL of a function call, without asking for a type annotation. Return `skipTypeAnnotations: true` from `resolveQuery`:

  ```ts
  // 🔴 Before: Query is missing type annotation
  // 🟢 After:  no error, and the SQL is still checked
  db.run("all");
  ```

  A plugin's own `typeCheck` now also runs when the function is generic, in place of SafeQL's check.

- 321b51f: The published files no longer have a hash in their names, so a `pnpm patch` can also fit the next release:

  ```sh
  # 🔴 Before: a new name when the code changes
  dist/shared/eslint-plugin.CX-lprjy.mjs
  # 🟢 After:  the same name
  dist/shared/rules.mjs
  ```

## 6.2.1

No changes in this release.

## 6.2.0

### Minor Changes

- 66977a6: Add to the plugin API:

  - `resolveQuery` can return SQL that is passed as text.
  - `transform`, returned from `onTarget`, says what a tag returns.
  - `checksChoices` checks queries that choose between fragments.
  - `createShadowDatabase` runs migrations in the plugin's own database.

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
