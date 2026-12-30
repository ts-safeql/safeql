---
layout: doc
---

# SafeQL :handshake: Postgres.js

SafeQL is compatible with [Postgres.js](https://github.com/porsager/postgres) through `@ts-safeql/plugin-postgres-js`.

## Using the Postgres.js Plugin (Experimental)

::: warning EXPERIMENTAL
The Postgres.js plugin is experimental and may change in future releases.
:::

```bash
npm install @ts-safeql/plugin-postgres-js
```

```js
// eslint.config.js
import safeql from "@ts-safeql/eslint-plugin/config";
import postgresjs from "@ts-safeql/plugin-postgres-js";
import { defineConfig } from "eslint/config";

export default defineConfig(
  // ...
  safeql.configs.connections({
    databaseUrl: "postgres://user:pass@localhost:5432/db",
    plugins: [postgresjs()],
  }),
);
```

Once configured, SafeQL will lint normal postgres.js queries and the helper forms the plugin understands:

```typescript
import postgres from "postgres";

const sql = postgres();

// Wrong column
const query = sql`SELECT idd FROM users`;
//                       ~~~ Error: column "idd" does not exist

// Missing type annotation
const fixedQuery = sql`SELECT id FROM users`;
//                 ~~~ Error: Query is missing type annotation

// Correct
const typedQuery = sql<{ id: number }[]>`SELECT id FROM users`;
```

### Support Matrix

Legend: `✅` supported, `⚠️` partial support, `❌` unsupported.

| Feature                              | Support | Notes                                                                                                                                                          |
| ------------------------------------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tagged queries                       | ✅      | Plain `` sql`...` `` queries are validated normally, including type annotation suggestions and fixes                                                           |
| Query modifiers                      | ✅      | Query chains like ``sql`...`.values()``, `.raw()`, `.describe()`, `.execute()`, `.cursor()`, and `.forEach()` are analyzed through the underlying tagged query |
| Identifier helpers                   | ✅      | `sql("users")`, `sql("id")`, `sql("name", "age")`, and `sql(["name", "age"])` are rewritten to escaped identifiers and column lists                            |
| Object helpers                       | ✅      | `sql(object)`, `sql(object, "name", "age")`, and `sql(object, ["name", "age"] as const)` are supported in common `INSERT` and `UPDATE` helper positions        |
| Array and values helpers             | ✅      | `sql(array)` works in common `IN (...)` and `VALUES (...)` forms, including 1D and matrix-style input                                                          |
| Multi-row insert helpers             | ✅      | `sql(rows)` and `sql(rows, "name", "age")` are supported in common `INSERT` helper positions                                                                   |
| Direct nested fragments              | ✅      | Fragment variables and inline nested tags like `${where}` and `${sql\`...\`}` are inlined into the outer query                                                 |
| Typed helpers                        | ✅      | `sql.typed(value, oid)` has the type of the OID when PostgreSQL defines it. `sql.typed.foo(...)` is treated as a parameter without a type                      |
| `sql.array` and `sql.json`           | ✅      | `sql.json(...)` is `jsonb`. `sql.array(...)` has the type the driver sends, which is `text[]` for numbers unless you pass a type: `sql.array(ids, 23)`         |
| Unsafe SQL                           | ✅      | `sql.unsafe(...)` is inlined and checked when the SQL string is statically known                                                                               |
| Direct ordering fragments            | ✅      | Direct fragments like `ORDER BY ${sql\`age DESC\`}` are supported                                                                                              |
| Copy stream queries                  | ✅      | Copy forms like ``sql`COPY ... FROM STDIN`.writable()`` and ``sql`COPY ... TO STDOUT`.readable()`` are validated through the underlying tagged query           |
| Conditional fragments                | ✅      | `${name ? sql\`WHERE name = ${name}\` : sql\`\`}` is checked [in every version](#choosing-between-fragments)                                                   |
| Fragments known only at runtime      | ❌      | Examples: a fragment a function returns, and a fragment in a `let` variable                                                                                    |
| Array-built ordering                 | ❌      | Example: `ORDER BY ${Object.entries(ordering).flatMap(...)}`                                                                                                   |
| Identifier transforms                | ❌      | Examples: `postgres({ transform: postgres.camel })` and `sql("aTest")`                                                                                         |
| Multiple statements with `.simple()` | ❌      | Example: ``sql`SELECT 1; SELECT 2;`.simple()``                                                                                                                 |

Helper-position detection (`INSERT`, `UPDATE`, `IN`, `VALUES`, `SELECT`, etc.) mirrors postgres.js's own keyword resolution: the builder is chosen from the last matching keyword in the preceding SQL. This means the plugin reproduces postgres.js's runtime behavior, including its edge cases — for example a stray `AS` in `CAST(x AS date)` can influence which builder is selected, exactly as it would in postgres.js.

When the row is only known at runtime, such as a function parameter, SafeQL takes the column names from its TypeScript type. It skips the query when the type doesn't have them all, as in `Record<string, string>`, when a table or column name is only known at runtime, and for such rows in `VALUES ${sql(rows)}` and `SELECT ${sql(row)}`:

```typescript
type User = { id: number; nam: string };

function insert(user: User) {
  return sql`INSERT INTO users ${sql(user)}`;
  //                           ~~~~~~~~~~~~ Error: column "nam" of relation "users" does not exist
}
```

The [postgres.js demo](https://github.com/ts-safeql/safeql/tree/master/demos/postgresjs-demo) intentionally keeps unsupported cases visible.

### Choosing between fragments

When a query picks a fragment with `? :`, `&&`, `||` or `??`, SafeQL checks the query in every version it can have. An optional filter keeps one result type. An optional column gives a type for each version, or an optional field:

```typescript
const users = await sql<{ id: number }[] | { id: number; name: string }[]>`
  SELECT id ${full ? sql`, name` : sql``} FROM users
`;

const people = await sql<{ id: number; name?: string }[]>`
  SELECT id ${full ? sql`, name` : sql``} FROM users
`;
```

An error that only some versions have is reported with the condition that leads to it:

```typescript
sql`SELECT id FROM users ${name ? sql`WHERE nam = ${name}` : sql``}`;
//                                          ~~~ Error: column "nam" does not exist (when `name`)
```

The fragment can also be in a `const`. An error in it is then reported where the query uses it:

```typescript
const where = name ? sql`WHERE nam = ${name}` : sql``;
sql`SELECT id FROM users ${where}`;
//                       ~~~~~~~~ Error: column "nam" does not exist (when `name`)
```

Choices with the same condition switch together, so a column and the `JOIN` it needs can be behind the same one. The condition can be written in another way, such as `team !== null` in one place and `team === null` in the other. SafeQL can't tell that two different conditions never happen together, and reports an error that such a pair would cause.

A query with more than 64 versions is checked with one fragment changed at a time, which is enough for a search with many optional filters. Its result type isn't checked when one of the fragments changes it, such as an optional column. Use [`maxQueryVersions`](/api/#connections-maxqueryversions-optional) to change the limit.

## Manual Configuration

If you prefer not to use the plugin, you can still configure SafeQL for plain postgres.js tags:

::: tabs key:eslintrc

== Flat Config

```js
// eslint.config.js

import safeql from "@ts-safeql/eslint-plugin/config";
import { defineConfig } from "eslint/config";

export default defineConfig(
  // ...
  safeql.configs.connections({
    targets: [{ tag: "sql", transform: "{type}[]" }],
  }),
);
```

== Legacy Config

1. Add `@ts-safeql/eslint-plugin` to your ESLint plugins:

```json{3}
// .eslintrc.json

{
  "plugins": [..., "@ts-safeql/eslint-plugin"],
  ...
}
```

2. Add `@ts-safeql/check-sql` to your rules and set the `connections` option:

```json
// .eslintrc.json

{
  "rules": {
    "@ts-safeql/check-sql": [
      "error",
      {
        "connections": [
          {
            "targets": [{ "tag": "sql", "transform": "{type}[]" }]
          }
        ]
      }
    ]
  }
}
```

:::

Once you've set up your configuration, you can start linting your queries:

```typescript
import { sql } from "postgres";
import { myClient } from "./myClient"; // Read the note above

// Before:
const query = sql`SELECT idd FROM users`
                         ~~~ Error: column "idd" does not exist // [!code error]

// After bug fix:
const query = sql`SELECT id FROM users`
              ~~~ Error: Query is missing type annotation // [!code error]

// After: ✅
const query = sql<{ id: number; }[]>`SELECT id FROM users`
```
