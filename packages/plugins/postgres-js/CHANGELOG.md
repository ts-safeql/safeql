# @ts-safeql/plugin-postgres-js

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

- 9154ecf: Postgres.js queries that choose a fragment with `&&`, `||` or `??` are now checked in every version, as with `? :`:

  ```ts
  sql`INSERT INTO users (name, role) VALUES (${name}, ${role ?? sql`DEFAULT`})`;
  ```

  A value helper that may be left out works too, such as `${tags ? sql.array(tags) : null}`.

- 1219ba4: A `null` that a Postgres.js fragment writes to a `NOT NULL` column is now reported, as it already was outside a fragment:

  ```ts
  sql`UPDATE users SET ${sql`name = ${name}`} WHERE id = ${id}`; // name: string | null
  ```

  Other errors in a fragment point to the exact place in it. A result type that lists a `null` the query never returns is reported too, as in ``sql`coalesce(email, ${"none"})` ``.

  Plugins can return a nested template as `template` from `onExpression` to get the same.

- 72819eb: Conditions that ask the same thing in different ways now switch a query's fragments together. In this query, `teams.name` is only selected when `teams` is joined, so no error is reported:

  ```ts
  sql`
    SELECT users.id ${mode === "full" ? sql`, teams.name` : sql``}
    FROM users ${mode !== "full" ? sql`` : sql`JOIN teams ON teams.id = users.team_id`}
  `;
  ```

  SafeQL understands `===`, `==`, `!`, `&&`, `||`, `Boolean(...)` and checks for `null`. An error lists only the conditions it needs, such as ``(when `name` and `exact`)``.

- 5ec3591: The result type of a Postgres.js query with an optional column is now checked. It is a union with a type for each version of the query:

  ```ts
  sql<{ id: number }[] | { id: number; name: string }[]>`
    SELECT id ${full ? sql`, name` : sql``} FROM users
  `;
  ```

  You can also write it as one type with an optional field: `{ id: number; name?: string }[]`.

### Patch Changes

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
