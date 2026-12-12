# @ts-safeql/generate

## 5.4.6

### Patch Changes

- 39d8566: Infer the type and nullability of `GREATEST` and `LEAST`, which return `NULL` only when every argument is `NULL`.
- 39d8566: Keep `->>` and `#>>` results nullable when their operands are known to be non-null, as in `COALESCE(data, '{}') ->> 'key'` or `data ->> 'key'` with `WHERE data IS NOT NULL`, since a missing key still returns `NULL`.
- eecc7a5: Preserve literal types from every branch of multi-branch unions.

## 5.4.5

No changes in this release.

## 5.4.4

No changes in this release.

## 5.4.3

### Patch Changes

- ea9a74a: Infer `COALESCE` as nullable unless at least one argument is non-nullable, matching PostgreSQL semantics.
- edd26d3: Escape quotes, backslashes, and control characters in inferred string literal and enum types, and use the same escaping when comparing existing annotations.

## 5.4.2

## 5.4.1

## 5.4.0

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

### Patch Changes

- da3eae3: Speed up query type generation. Queries that are linted repeatedly (watch mode, CI runs, or the same query reused across files) are now much faster, and per-query cost no longer grows with the size of your database schema.
- 4f56bd9: Fix SQL type inference for nullable booleans, CTEs, and subselects.

  Nullable boolean expressions (for example `CASE WHEN … THEN col = 1 ELSE NULL END`) now infer `boolean | null` instead of being dropped. Columns selected through CTEs or subselects keep the nullability from their defining query, including after `LEFT JOIN`. Column references inside those scopes also resolve against the selected output name, not only an explicit alias.

## 5.3.2

## 5.3.1

### Patch Changes

- 99d16d6: Fix two JSON-related typing edge cases in SafeQL:

  - In `@ts-safeql/generate`, infer `->>` and `#>>` as `text` even when the left side type is not fully known, preventing generated `unknown` types inside JSON object/array expressions.
  - In `@ts-safeql/eslint-plugin`, treat `any` as a wildcard during expected/generated comparison so JSON columns typed as `any` no longer produce false mismatches against concrete annotations.

## 5.3.0

### Minor Changes

- 1933241: Improve view nullability typing.

  PostgreSQL reports view columns as nullable by default, so SafeQL previously over-widened many generated types. SafeQL now inspects the view definition and infers non-nullability from the actual SQL expression, while staying conservative when a view cannot be proven safely.

### Patch Changes

- c3de392: Fix `RIGHT`/`FULL JOIN` nullability when the base (left) relation is aliased.

  A column selected from the base relation of a `RIGHT`/`FULL JOIN` is nullable (its row may be absent when the other side has no match), and SafeQL already inferred this when the base relation had no alias. But the base relation's alias was never tracked, so `SELECT m.id FROM member m RIGHT JOIN member_team mt ON ...` incorrectly typed `m.id` as non-null. The join analysis now records the base relation's alias and matches nullability against it, so aliased and unaliased base relations behave the same.

## 5.2.2

## 5.2.1

### Patch Changes

- db93d38: Fix `Internal error: relName is undefined` when the base (leftmost) relation in a join is a subquery (e.g. `FROM (SELECT ...) t CROSS JOIN ...`).

## 5.2.0

### Patch Changes

- 9f9a35e: Fix inferred TypeScript return types for scalar subqueries when the inner select always returns one row (e.g. `count(*)` without `GROUP BY` → `string` instead of `string | null` for int8). Detect aggregates from the database catalog. Also fix inference for empty array literals, typed array casts, and joins with set-returning functions.

## 5.1.2

### Patch Changes

- e6de29c: Infer columns selected from views as non-null when equality predicates guarantee their presence.

## 5.1.1

### Patch Changes

- c88fb95: Improve inference for columns selected from subqueries inside join trees.

## 5.1.0

### Minor Changes

- 71d63b5: Smaller install: removed several `@ts-safeql/*` packages from runtime dependencies and inlined them into the published bundle.

  If you use `@ts-safeql/generate` directly, install `libpg-query` alongside it — it's now a peer dependency.

### Patch Changes

- 71d63b5: Fix TypeScript types failing to resolve in CommonJS projects.

## 5.0.0

### Patch Changes

- Updated dependencies [acd33af]
  - @ts-safeql/shared@5.0.0
  - @ts-safeql/test-utils@0.0.61
  - @ts-safeql/sql-ast@5.0.0

## 4.2.0

### Patch Changes

- @ts-safeql/shared@4.2.0
- @ts-safeql/sql-ast@4.2.0
- @ts-safeql/test-utils@0.0.60

## 4.1.1

### Patch Changes

- 58fcf59: fix: correct inference for array_agg and scalar subqueries in CTEs
  - @ts-safeql/shared@4.1.1
  - @ts-safeql/sql-ast@4.1.1
  - @ts-safeql/test-utils@0.0.59

## 4.1.0

### Minor Changes

- f05d9f4: Added support for `unnest` function in type inference. This allows correct typing when expanding arrays into rows, including support for multidimensional arrays and enums.

### Patch Changes

- @ts-safeql/shared@4.1.0
- @ts-safeql/sql-ast@4.1.0
- @ts-safeql/test-utils@0.0.58

## 4.0.9

### Patch Changes

- 3b980f9: Fix inference for array of enums (it now expands to the enum's members instead of `unknown[]`).
  - @ts-safeql/shared@4.0.9
  - @ts-safeql/sql-ast@4.0.9
  - @ts-safeql/test-utils@0.0.57

## 4.0.8

### Patch Changes

- 8c935fc: fix: correct type inference for CTEs with aggregations and joins
- 5d90bb3: fix: apply column overrides correctly when using aliased columns in RETURNING clause
  - @ts-safeql/shared@4.0.8
  - @ts-safeql/sql-ast@4.0.8
  - @ts-safeql/test-utils@0.0.56

## 4.0.7

### Patch Changes

- @ts-safeql/shared@4.0.7
- @ts-safeql/sql-ast@4.0.7
- @ts-safeql/test-utils@0.0.55

## 4.0.6

### Patch Changes

- e020435: fixed an issue where custom type was inferred incorrectly in conjunction with custom columns
- 6d1a7dc: fixed an issue where json/b fields weren't transformed when using `fieldTransform`
  - @ts-safeql/shared@4.0.6
  - @ts-safeql/sql-ast@4.0.6
  - @ts-safeql/test-utils@0.0.54

## 4.0.5

### Patch Changes

- @ts-safeql/shared@4.0.5
- @ts-safeql/sql-ast@4.0.5
- @ts-safeql/test-utils@0.0.53

## 4.0.4

### Patch Changes

- c1919e2: improve insert statement validation
  - @ts-safeql/shared@4.0.4
  - @ts-safeql/sql-ast@4.0.4
  - @ts-safeql/test-utils@0.0.52

## 4.0.3

### Patch Changes

- 6ec9a46: Fixed type inference for scalar subqueries in select lists.
  - @ts-safeql/shared@4.0.3
  - @ts-safeql/sql-ast@4.0.3
  - @ts-safeql/test-utils@0.0.51

## 4.0.2

### Patch Changes

- bd0f64b: Fixed jsonb `->>` and `#>>` operators to correctly infer nullable types when left expressions contain column references.
  - @ts-safeql/shared@4.0.2
  - @ts-safeql/sql-ast@4.0.2
  - @ts-safeql/test-utils@0.0.50

## 4.0.1

### Patch Changes

- @ts-safeql/shared@4.0.1
- @ts-safeql/sql-ast@4.0.1
- @ts-safeql/test-utils@0.0.49

## 4.0.0

### Major Changes

- b6fa80d: BREAKING: SafeQL now requires the latest minore releases of `libpg-query` which use WASM builds instead of native binaries. This change imporves compatibility across different platforms and eliminates native compilation issues.

### Patch Changes

- @ts-safeql/shared@4.0.0
- @ts-safeql/sql-ast@4.0.0
- @ts-safeql/test-utils@0.0.48

## 3.6.12

### Patch Changes

- a15d97b: fix: Support type overrides in RETURNING clause (@oneofthezombies)
  - @ts-safeql/shared@3.6.12
  - @ts-safeql/sql-ast@3.6.12
  - @ts-safeql/test-utils@0.0.47

## 3.6.11

### Patch Changes

- e3629fa: improved A_Expr inference
- f44a45a: improved sql inference with nested context
- Updated dependencies [e3629fa]
- Updated dependencies [f44a45a]
  - @ts-safeql/shared@3.6.11
  - @ts-safeql/test-utils@0.0.46
  - @ts-safeql/sql-ast@3.6.11

## 3.6.10

### Patch Changes

- 6dac381: when using `returning`, take into consideration overriden columns
  - @ts-safeql/shared@3.6.10
  - @ts-safeql/sql-ast@3.6.10
  - @ts-safeql/test-utils@0.0.45

## 3.6.9

### Patch Changes

- 6866b19: improve column resolution in subselects
  - @ts-safeql/shared@3.6.9
  - @ts-safeql/sql-ast@3.6.9
  - @ts-safeql/test-utils@0.0.44

## 3.6.8

### Patch Changes

- 988ef3a: fixed an issue where query was incorrectly inferred when dealing with nested expressions
  - @ts-safeql/shared@3.6.8
  - @ts-safeql/sql-ast@3.6.8
  - @ts-safeql/test-utils@0.0.43

## 3.6.7

### Patch Changes

- @ts-safeql/shared@3.6.7
- @ts-safeql/sql-ast@3.6.7
- @ts-safeql/test-utils@0.0.42

## 3.6.6

### Patch Changes

- 42326c2: fixed an issue when the wrong type was returned in some cases when using CTEs
  - @ts-safeql/shared@3.6.6
  - @ts-safeql/sql-ast@3.6.6
  - @ts-safeql/test-utils@0.0.41

## 3.6.5

### Patch Changes

- @ts-safeql/shared@3.6.5
- @ts-safeql/sql-ast@3.6.5
- @ts-safeql/test-utils@0.0.40

## 3.6.4

### Patch Changes

- @ts-safeql/shared@3.6.4
- @ts-safeql/sql-ast@3.6.4
- @ts-safeql/test-utils@0.0.39

## 3.6.3

### Patch Changes

- af2f38e: fixed an issue when dealing with column reference alias inside a subselect
  - @ts-safeql/shared@3.6.3
  - @ts-safeql/sql-ast@3.6.3
  - @ts-safeql/test-utils@0.0.38

## 3.6.2

### Patch Changes

- 226d29e: fixed an issue where the inferred typed was incorrect when dealing with arithmetic operations
  - @ts-safeql/shared@3.6.2
  - @ts-safeql/sql-ast@3.6.2
  - @ts-safeql/test-utils@0.0.37

## 3.6.1

### Patch Changes

- e583c77: fixed an issue when dealing with AExpr and NullTest nodes
  - @ts-safeql/shared@3.6.1
  - @ts-safeql/sql-ast@3.6.1
  - @ts-safeql/test-utils@0.0.36

## 3.6.0

### Minor Changes

- d215453: Added support for literal inference. SafeQL will now be able to infer string literals from your queries:

  ```ts
  // Before:
  sql<{ col: string }>`SELECT ${"value"} FROM table`;
  sql<{ col: string }>`SELECT CASE WHEN ${condition} THEN 'a' ELSE 'b' END`;

  // After:
  sql<{ col: "value" }>`SELECT ${"value"} FROM table`;
  sql<{ col: "a" | "b" }>`SELECT CASE WHEN ${condition} THEN 'a' ELSE 'b' END`;
  ```

  This behavior could be disabled or adjusted in the `connections.inferLiterals`.

### Patch Changes

- @ts-safeql/shared@3.6.0
- @ts-safeql/sql-ast@3.6.0
- @ts-safeql/test-utils@0.0.35

## 3.5.1

### Patch Changes

- @ts-safeql/shared@3.5.1
- @ts-safeql/sql-ast@3.5.1
- @ts-safeql/test-utils@0.0.34

## 3.5.0

### Minor Changes

- f1a976d: **Improved Error Reporting** - Previously, errors could point to incorrect positions due to query transformations behind the scene. Now, errors align precisely with your source code, making debugging easier.

  **Better Type Handling** - String expressions previously required manual casting to work with stricter types like enums, often causing type errors. This update removes the need for manual casting by ensuring seamless compatibility.

  **Forceful Shadow Database Dropping** - When using the migrations strategy, shadow databases are now forcefully dropped (if supported). This is an internal improvement to prevent edge cases and ensure smoother migrations.

### Patch Changes

- @ts-safeql/shared@3.5.0
- @ts-safeql/sql-ast@3.5.0
- @ts-safeql/test-utils@0.0.33

## 3.4.9

### Patch Changes

- 20ba38b: fixed an issue when trying to select with duplicate columns and alias
  - @ts-safeql/shared@3.4.9
  - @ts-safeql/sql-ast@3.4.9
  - @ts-safeql/test-utils@0.0.32

## 3.4.8

### Patch Changes

- 50b4b12: Fixed an issue when selecting from nested join expressions
  - @ts-safeql/shared@3.4.8
  - @ts-safeql/sql-ast@3.4.8
  - @ts-safeql/test-utils@0.0.31

## 3.4.7

### Patch Changes

- 10a2bb4: fix: correct non nullable column consideration
  - @ts-safeql/shared@3.4.7
  - @ts-safeql/sql-ast@3.4.7
  - @ts-safeql/test-utils@0.0.30

## 3.4.6

### Patch Changes

- fae01df: fixed an issue where type could be inferred as unknown and nullable when using aliases in some cases
  - @ts-safeql/shared@3.4.6
  - @ts-safeql/sql-ast@3.4.6
  - @ts-safeql/test-utils@0.0.29

## 3.4.5

### Patch Changes

- 9517548: Make LIKE and NOT LIKE expressions non-nullable
- bdc6b39: Fix nullability for CASE WHEN with equality expression
  - @ts-safeql/shared@3.4.5
  - @ts-safeql/sql-ast@3.4.5
  - @ts-safeql/test-utils@0.0.28

## 3.4.4

### Patch Changes

- 541eb83: Infer IS (NOT) NULL as `boolean` instead of `boolean | null`
  - @ts-safeql/shared@3.4.4
  - @ts-safeql/sql-ast@3.4.4
  - @ts-safeql/test-utils@0.0.27

## 3.4.3

### Patch Changes

- @ts-safeql/shared@3.4.3
- @ts-safeql/sql-ast@3.4.3
- @ts-safeql/test-utils@0.0.26

## 3.4.2

### Patch Changes

- @ts-safeql/shared@3.4.2
- @ts-safeql/sql-ast@3.4.2
- @ts-safeql/test-utils@0.0.25

## 3.4.1

### Patch Changes

- 0e1b971: fixed an issue where a query with union would fail
  - @ts-safeql/shared@3.4.1
  - @ts-safeql/sql-ast@3.4.1
  - @ts-safeql/test-utils@0.0.24

## 3.4.0

### Patch Changes

- @ts-safeql/shared@3.4.0
- @ts-safeql/sql-ast@3.4.0
- @ts-safeql/test-utils@0.0.23

## 3.3.2

### Patch Changes

- 09175c6: fix: distinguish schema in table/column resolution (by @TanguyFir)
  - @ts-safeql/shared@3.3.2
  - @ts-safeql/sql-ast@3.3.2
  - @ts-safeql/test-utils@0.0.22

## 3.3.1

### Patch Changes

- @ts-safeql/shared@3.3.1
- @ts-safeql/sql-ast@3.3.1
- @ts-safeql/test-utils@0.0.21

## 3.3.0

### Patch Changes

- @ts-safeql/shared@3.3.0
- @ts-safeql/sql-ast@3.3.0
- @ts-safeql/test-utils@0.0.20

## 3.2.2

### Patch Changes

- @ts-safeql/shared@3.2.2
- @ts-safeql/sql-ast@3.2.2
- @ts-safeql/test-utils@0.0.19

## 3.2.1

### Patch Changes

- @ts-safeql/shared@3.2.1
- @ts-safeql/sql-ast@3.2.1
- @ts-safeql/test-utils@0.0.18

## 3.2.0

### Minor Changes

- 9c8ead2: This release introduces a lot of (internal) changes, but to be honest, I'm too lazy to write them all down so I'll mention the highlights:

  ### SafeQL supports Flat Config! 🎉

  You can now use SafeQL with the new ESLint [Flat Config](https://eslint.org/docs/latest/use/configure/configuration-files#configuration-file) API:

  ```js
  // eslint.config.js

  import safeql from "@ts-safeql/eslint-plugin/config";
  import tseslint from "typescript-eslint";

  export default tseslint.config(
    // ...
    safeql.configs.connections({
      // ...
    }),
  );
  ```

  ### SafeQL is now built for both ESM and CJS

  Up until now, I built SafeQL using only TSC (targeting CJS). In order to support both ESM and CJS, I had to use a different build system. I chose to use [unbuild](https://github.com/unjs/unbuild) because it's awesome.

### Patch Changes

- @ts-safeql/shared@3.2.0
- @ts-safeql/sql-ast@3.2.0
- @ts-safeql/test-utils@0.0.17

## 3.1.0

### Minor Changes

- 56c956c: You can now modify the expected type for each table column. This could be useful when dealing with
  dynamic types such as JSONB or when you want to enforce a specific type for a column.

  ```json
  {
    // ...,
    "overrides": {
      "columns": {
        "table_name.column_name": "CustomType"
      }
    }
  }
  ```

  You can read more about it in the [documentation](https://safeql.dev/api/#connections-overrides-columns-optional)

### Patch Changes

- @ts-safeql/shared@3.1.0
- @ts-safeql/test-utils@0.0.16

## 3.0.2

### Patch Changes

- @ts-safeql/shared@3.0.2
- @ts-safeql/test-utils@0.0.15

## 3.0.1

### Patch Changes

- @ts-safeql/shared@3.0.1
- @ts-safeql/test-utils@0.0.14

## 3.0.0

### Major Changes

- 649a592: Significantly improved the validation and type-inference of JSON/B expressions (e.g., jsonb_agg, json_build_object).

  Before:

  ```ts
  sql<{ rows: any[] }>`
    SELECT jsonb_agg(json_build_object('id', id, 'name', name)) AS rows
  `;
  ```

  After:

  ```ts
  sql<{ rows: { id: number; name: string }[] }>`
    SELECT jsonb_agg(json_build_object('id', id, 'name', name)) AS rows
  `;
  ```

### Patch Changes

- 7475acd: improve query type inference by AST lookup
- ad221c9: improved json/b type inference for subselects and aggregators
- 54de7d2: fixed json/b type inference bugs
- 3614126: fix build artifact
- Updated dependencies [7475acd]
- Updated dependencies [3614126]
  - @ts-safeql/shared@3.0.0
  - @ts-safeql/test-utils@0.0.13

## 3.0.0-next.4

### Patch Changes

- 7475acd: improve query type inference by AST lookup
- Updated dependencies [7475acd]
  - @ts-safeql/shared@3.0.0-next.4
  - @ts-safeql/test-utils@0.0.13-next.4

## 3.0.0-next.3

### Patch Changes

- fixed json/b type inference bugs
  - @ts-safeql/shared@3.0.0-next.3
  - @ts-safeql/test-utils@0.0.13-next.3

## 3.0.0-next.2

### Patch Changes

- fix build artifact
- Updated dependencies
  - @ts-safeql/test-utils@0.0.13-next.2
  - @ts-safeql/shared@3.0.0-next.2

## 3.0.0-next.1

### Patch Changes

- improved json/b type inference for subselects and aggregators
  - @ts-safeql/shared@3.0.0-next.1
  - @ts-safeql/test-utils@0.0.13-next.1

## 3.0.0-next.0

### Major Changes

- Significantly improved the validation and type-inference of JSON/B expressions (e.g., jsonb_agg, json_build_object).

Before:

```ts
sql<{ rows: any[] }>`
  SELECT jsonb_agg(json_build_object('id', id, 'name', name)) AS rows
`;
```

After:

````ts
sql<{ rows: { id: number; name: string }[] }>`
  SELECT jsonb_agg(json_build_object('id', id, 'name', name)) AS rows
`;

### Patch Changes

- @ts-safeql/shared@3.0.0-next.0
- @ts-safeql/test-utils@0.0.13-next.0

## 1.0.3

### Patch Changes

- d1b88ff: fixed an issue when selecting from a subselect with a join

## 1.0.2

### Patch Changes

- 5e35a22: Improve join expressions detection

## 1.0.1

### Patch Changes

- 0340f4c: feat: add `nullAsUndefined` and `nullAsOptional` connection options
- 895c4dc: select from subselect with alias should not throw internal error

## 1.0.0

### Major Changes

- f874247: # Enhanced Nullability Checks

  Previously, SafeQL adopted an optimistic standpoint, presuming a returned column to be non-nullable until established otherwise. Albeit this assumption worked fine in a majority of situations, it occasionally led to false positives. To illustrate, let's take a case of `SELECT max(col) FROM ...`. Previously, such a query returned a non-nullable column, disregarding that the `max` function could return `null` if the result set contained no rows (unlike other functions such as `count`).

  ```ts
  // ❌ Previously, this would be considered non-nullable
  const result = await sql<{ max: number }>`SELECT max(col) FROM tbl WHERE FALSE`;

  // ✅ Now, this is considered nullable
  const result = await sql<{ max: number | null }>`SELECT max(col) FROM tbl WHERE FALSE`;

  // ✅✅ You could add a fallback via `coalesce` to make it non-nullable again
  const result = await sql<{ max: number }>`SELECT coalesce(max(col), '0') FROM tbl WHERE FALSE`;
````

Moreover, the nullability checks for WHERE clauses have been enhanced.

```ts
// ❌ Previously, SafeQL annotated a nullable column as null,
// even though it was checked for nullability:
const result = await sql<{ text_nullable: string | null }>`
  SELECT text_nullable FROM tbl WHERE text_nullable IS NOT NULL
`;

// ✅ Now, SafeQL accurately annotates the column as non-nullable
const result = await sql<{ text_nullable: string }>`
  SELECT text_nullable FROM tbl WHERE text_nullable IS NOT NULL
`;
```

### Patch Changes

- Updated dependencies [f874247]
  - @ts-safeql/shared@0.2.0
  - @ts-safeql/test-utils@0.0.12

## 0.1.1

### Patch Changes

- c5b4af1: add support for custom type overrides
- Updated dependencies [c5b4af1]
  - @ts-safeql/shared@0.1.1
  - @ts-safeql/test-utils@0.0.11

## 0.1.0

### Minor Changes

- 30965b2: add support for regex matching

### Patch Changes

- Updated dependencies [30965b2]
  - @ts-safeql/shared@0.1.0
  - @ts-safeql/test-utils@0.0.10

## 0.0.15

### Patch Changes

- 77c060d: fix array type inference.
  change default time(tz) type to string.
- Updated dependencies [77c060d]
  - @ts-safeql/shared@0.0.9
  - @ts-safeql/test-utils@0.0.9

## 0.0.14

### Patch Changes

- 55c010d: update dependencies
- Updated dependencies [55c010d]
  - @ts-safeql/test-utils@0.0.8
  - @ts-safeql/shared@0.0.8

## 0.0.13

### Patch Changes

- 071ef8d: fixed an issue where domain types could potentially crash the plugin

## 0.0.12

### Patch Changes

- 9ac7829: **breaking** Return array tuple rather than a stringified type (e.g `"{ property: string }"` -> `[["property", "string"]]`)

## 0.0.11

### Patch Changes

- Updated dependencies [ac05926]
- Updated dependencies [92505a1]
  - @ts-safeql/shared@0.0.7
  - @ts-safeql/test-utils@0.0.7

## 0.0.10

### Patch Changes

- 5cf757a: add support for enums. for example, given the following schema:

  ```sql
  CREATE TYPE mood AS ENUM ('sad', 'ok', 'happy');

  CREATE TABLE person (
      ...,
      mood mood NOT NULL
  );
  ```

  we get the exact enum type:

  ```ts
  sql<{ mood: "sad" | "ok" | "happy" }[]>`SELECT mood FROM person`;
  ```

## 0.0.9

### Patch Changes

- ea64b55: fixed an issue when introspecting a nullable column that was evaluated as "any" caused a mismatch

## 0.0.8

### Patch Changes

- c431a4e: fix a bug where columns were non-nullable while they should've been due to right/full join expressions

  ![column nullability by joins](https://user-images.githubusercontent.com/10504365/196818229-c6b43fa3-8a48-4891-800b-0151c35077d8.gif)

## 0.0.7

### Patch Changes

- a6b0301: expose `createGenerator` which creates a `generate` function with a cache inside (rather than global)
- Updated dependencies [a6b0301]
  - @ts-safeql/shared@0.0.6
  - @ts-safeql/test-utils@0.0.6

## 0.0.6

### Patch Changes

- fbdfb61: Change autofix fromNullable generic (e.g. `Nullable<string>`) to type union format (e.g. string | null)
- 7bf6f6a: update packages postgres dependency to 3.3.0
- Updated dependencies [7bf6f6a]
  - @ts-safeql/shared@0.0.5
  - @ts-safeql/test-utils@0.0.5

## 0.0.5

### Patch Changes

- 1467215: when returning an array column, return an array type instead of identifer (e.g instead of `Array<type>` return `type[]`).

## 0.0.4

### Patch Changes

- 3d3ca50: allow (column) field case transformation (e.g `"fieldTransform": "camel"` - `user_id` → `userId`)
- Updated dependencies [3d3ca50]
  - @ts-safeql/shared@0.0.4
  - @ts-safeql/test-utils@0.0.4

## 0.0.3

### Patch Changes

- 69b874e: you can now override the default types (e.g. timestamp -> DateTime) by adding an `overrides` property to the config:

  ```ts
  // safeql.config.ts
  import { definedConfig } from "@ts-safeql/eslint-plugin";

  export default definedConfig({
    // ...
    overrides: {
      types: {
        timestamp: "DateTime",
      },
    },
  });
  ```

  or

  ```json
  // .eslintrc.json
  {
    // ...
    "connections": {
      // ...,
      "overrides": {
        "types": {
          "timestamp": "DateTime"
        }
      }
    }
  }
  ```

- Updated dependencies [69b874e]
  - @ts-safeql/shared@0.0.3
  - @ts-safeql/test-utils@0.0.3

## 0.0.2

### Patch Changes

- 557d419: Improve type inference for non-table columns
- Updated dependencies [557d419]
  - @ts-safeql/shared@0.0.2
  - @ts-safeql/test-utils@0.0.2

## 0.0.1

### Patch Changes

- initial release
- Updated dependencies
  - @ts-safeql/shared@0.0.1
  - @ts-safeql/test-utils@0.0.1
