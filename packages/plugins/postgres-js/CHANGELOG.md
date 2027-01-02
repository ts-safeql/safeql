# @ts-safeql/plugin-postgres-js

## 6.2.4

### Patch Changes

- @ts-safeql/plugin-utils@6.2.4

## 6.2.3

### Patch Changes

- @ts-safeql/plugin-utils@6.2.3

## 6.2.2

### Patch Changes

- be2c45f: Accept Postgres.js helpers such as `sql(row)` and `sql(ids)` when the value is only known at runtime, such as a function parameter. SafeQL now checks the columns in the row's type, and skips the query when the type doesn't have them.

  ```ts
  type Person = { id: number; name: string };

  // 🔴 Before: The type "Helper<Person, []>" has no corresponding PostgreSQL type
  // 🟢 After:  no error
  const insert = (person: Person) => sql`INSERT INTO person ${sql(person)}`;
  ```

  Credits: @abrahamguo (#926)

- Updated dependencies [9dd878e]
- Updated dependencies [ae2296f]
- Updated dependencies [321b51f]
  - @ts-safeql/plugin-utils@6.2.2

## 6.2.1

### Patch Changes

- @ts-safeql/plugin-utils@6.2.1

## 6.2.0

### Minor Changes

- 66977a6: Check queries with optional parts, in every version they can have. A part can be chosen with `? :`, `&&`, `||` or `??`, and kept in a `const`. A query with more than 64 versions is checked one part at a time, without its result type if a part changes it. `maxQueryVersions` changes the limit.

  ```ts
  // 🔴 Before: The type "PendingQuery<any>" has no corresponding PostgreSQL type
  // 🟢 After:  column "nam" does not exist (when `name`)
  sql<{ id: number }[]>`
    SELECT id FROM users ${name ? sql`WHERE nam = ${name}` : sql``}
  `;
  ```

### Patch Changes

- 66977a6: Check queries on a client that is a property, such as `this.sql`, or whose type extends `Sql`.

  ```ts
  // context: { db: Sql }
  // 🔴 Before: not checked
  // 🟢 After:  column "nme" does not exist
  context.db`SELECT nme FROM member`;
  ```

  Credits: @abrahamguo (#819, #918)

- 66977a6: Apply `skipTypeAnnotations` only to the tag you set it on. To skip the `tx` of a transaction too, use `tag: "@(sql|tx)"`.

  ```ts
  // targets: [{ tag: "legacySql", skipTypeAnnotations: true }, { tag: "sql" }]
  // 🔴 Before: the type is still checked
  // 🟢 After:  no error
  legacySql<{ id: string }[]>`SELECT id FROM users`;
  ```

- Updated dependencies [66977a6]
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
