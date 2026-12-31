---
layout: doc
---

# API

All of the options that are mentioned below should be configured in your `eslintrc` config file
under the rule `"@ts-safeql/check-sql"`. Be sure to read the [Configuration](/guide/configuration.md) guide first.

[[toc]]

## `useConfigFile`

If set to `true`, SafeQL will look for a `safeql.config.ts` file in the root of your project.

```json
{
  "useConfigFile": true
}
```

```ts
// safeql.config.ts
import { defineConfig } from "@ts-safeql/eslint-plugin";

export default defineConfig({
  connections: {
    // ...
  },
});
```

::: info

This option **cannot** be used with [`connections`](#connections).

:::

## `connections`

Can be either an object that represents a single connection, or an array that represents multiple connections.

In most use cases, when you have only one database connection, you can pass a single object that
represents the type of the connection. For example:

```json
{
  "connections": {
    "databaseUrl": "postgres://user:pass@localhost:5432/dbname",
    "targets": [{ "tag": "sql" }]
  }
}
```

When working with multiple connections, you can pass an array of connections:

```json
{
  "connections": [
    {
      "databaseUrl": "postgres://user:pass@localhost:5432/dbname",
      "targets": [{ "tag": "sql" }]
    },
    {
      "databaseUrl": "postgres://user:pass@localhost:5432/dbname2",
      "targets": [{ "tag": "prisma.+($queryRaw|$executeRaw)" }]
    }
  ]
}
```

### `connections.databaseUrl`

The database URL that the plugin will use to infer the types of the queries, and report any errors.

::: info

- this option **cannot** be used with [`migrationsDir`](#connections-migrationsdir), [`connectionUrl`](#connections-connectionurl-optional), and [`databaseName`](#connections-databasename-optional)

:::

### `connections.plugins`

An array of connection plugins for custom connection strategies. See [official plugins](/guide/plugins#official-plugins) for available options.

```js
import myPlugin from "safeql-plugin-example";

// ...
plugins: [myPlugin({ /* plugin-specific options */ })],
```

::: info

- can be used alongside [`databaseUrl`](#connections-databaseurl) or [`migrationsDir`](#connections-migrationsdir) — non-connection hooks apply to the connection, while `createConnection` is only used when no other connection method is specified
- see the [Plugin API](/guide/plugins) guide for usage and authoring details

:::

### `connections.migrationsDir`

The path to the directory where your [database migrations](https://www.prisma.io/dataguide/types/relational/what-are-database-migrations) are located, either absolute or relative to the `package.json` nearest the linted file (only `.sql` migration files supported currently). For example:

```json
{
  "connections": {
    "migrationsDir": "prisma/migrations"
    // ...
  }
}
```

::: info

- this option **can** be used with [`databaseName`](#connections-databasename-optional).
- this option **can** be used with [`watchMode`](#connections-watchmode-optional).
- this option **can** be used with [`connectionUrl`](#connections-connectionurl-optional).
- this option **cannot** be used with [`databaseUrl`](#connections-databaseurl).

:::

### `connections.watchMode` (Optional)

Whether or not to recreate the shadow database when a migration file is changed. This option is only
relevant when [`migrationsDir`](#connections-migrationsdir) is used.

If no value is provided, then it will default to `true`.

```json
{
  "connections": {
    "migrationsDir": "...",
    "watchMode": true
    // ...
  }
}
```

::: info

- this option **must** be used with [`migrationsDir`](#connections-migrationsdir).
- this option **can** be used with [`connectionUrl`](#connections-connectionurl-optional).
- this option **can** be used with [`databaseName`](#connections-databasename-optional).
- this option **cannot** be used with [`databaseUrl`](#connections-databaseurl).

:::

### `connections.connectionUrl` (Optional)

If no value is provided, it will fallback to:

```
postgres://postgres:postgres@localhost:5432/postgres
```

When using [migrations](#connections-migrationsdir), we don't have a database URL. In order to
connect to Postgres, we need to connect to an existing database. The default value is:

A connection URL is required to create a shadow database to query the database
metadata so it can infer the types of the queries, and report any errors.

To use migrations without a PostgreSQL server, add the [PGlite plugin](/plugins/pglite). SafeQL then ignores this option.

::: tip SHADOW DATABASE

Shadow database is a database that is being used to query the migrations folder metadata. It is created
automatically by SafeQL, and [replaced when your migrations change](/guide/configuration#example-3-migrations).

:::

::: info

- this option **must** be used with [`migrationsDir`](#connections-migrationsdir).
- this option **can** be used with [`watchMode`](#connections-watchmode-optional).
- this option **can** be used with [`databaseName`](#connections-databasename-optional).
- this option **cannot** be used with [`databaseUrl`](#connections-databaseurl).

:::

### `connections.databaseName` (Optional)

The name of the shadow database that SafeQL creates, and replaces when your migrations change.
If no value is provided, the default value is `safeql_${underscore_dir_name}_{dir_path_hash}`.
Read more in [`connectionUrl`](#connections-connectionurl-optional) option. For example:

```json
{
  "connections": {
    "migrationsDir": "...",
    "databaseName": "my_shadow_db"
    // ...
  }
}
```

::: info

- this option **must** be used with [`migrationsDir`](#connections-migrationsdir).
- this option **can** be used with [`watchMode`](#connections-watchmode-optional).
- this option **can** be used with [`connectionUrl`](#connections-connectionurl-optional).
- this option **cannot** be used with [`databaseUrl`](#connections-databaseurl).

:::

### `connections.targets.tag`

The `targets` tell SafeQL where to look for the queries. It's an array of `tag` and `wrapper` targets.

```json
{
  "connections": {
    // ...
    "targets": [
      { "tag": "sql1" } // [!code focus]
      { "tag": "sql2" } // [!code focus]
      { "wrapper": "conn.query" } // [!code focus]
      { "wrapper": "conn.+(query|execute)" } // [!code focus]
      { "wrapper": { "regex": "conn2.+(query|execute)" } } // [!code focus]
      ]
  }
}
```

### `connections.targets.tag`

The name of the tag (which could be a string, regex, or a [glob pattern](/guide/configuration#example-6-using-glob-pattern)) that SafeQL will use to analyze the queries. For example:

```json
{
  "connections": {
    // ...
    "targets": [{ "tag": "sql" }] // [!code focus]
    // or use a glob pattern: // [!code focus]
    // "targets": [{ "tag": "prisma.+($queryRaw|$executeRaw)" }] // [!code focus]
    // or use regex: // [!code focus]
    // "targets": [{ "tag": "prisma\.($queryRaw|$executeRaw)" }] // [!code focus]
  }
}
```

for:

```ts
const sql = postgres();

sql`SELECT id FROM users`;

// will be fixed to
sql<{ id: number }>`SELECT id FROM users`;
```

::: tip

If you're using [Postgres.js](https://github.com/porsager/postgres), then be sure to check out the
guide on [how to use SafeQL with Postgres.js](/compatibility/postgres.js).

:::

::: info

- this option **cannot** be used with [`wrapper`](#connections-targets-wrapper) as a sibling property.

:::

### `connections.targets.wrapper`

The wrapper function that receives the sql tag as an argument:

```json
{
  "connections": {
    // ...
    "targets": [{ "wrapper": "conn.query" }] // [!code focus]
  }
}
```

```ts
const conn = new Client();

conn.query(...);
```

::: info

- this option **cannot** be used with [`tag`](#connections-tagname) as a sibling property.

:::

### `connections.targets.maxDepth` (Optional)

By default, SafeQL assumes that each wrapper has a direct descendant of an sql tag. In some cases, you may want to increase the depth of the sql tag lookup. For example:

```ts
conn.query(sql`SELECT id FROM users`); // depth = 0
conn.query([sql`SELECT id FROM users`]); // depth = 1
conn.query(...sql`SELECT id FROM users`); // depth = 1
conn.query(...[sql`SELECT id FROM users`]); // depth = 2
```

In this case, you can use the `maxDepth` option to specify the maximum depth of the sql tag. For example:

```json
{
  "connections": {
    // ...
    "targets": [
      {
        "wrapper": "conn.query",
        "maxDepth": 2 // [!code focus]
      }
    ]
  }
}
```

### `connections.targets.transform` (Optional)

Transform the end result of the query. For example, if you want to transform the result of the query
to be an array of objects, you can use the following:

```json{7}
{
  "connections": {
    // ...
    "targets": [
      {
        // ...
        "transform": "{type}[]"
      }
    ]
  }
}
```

::: tip EXAMPLES

- `"{type}[]"` will transform the type to an array of the type.
- `["colname", "x_colname"]` will replace `colname` with `x_colname` in the type.
- `["{type}[]", ["colname", x_colname"]]` will do both

:::

### `connections.targets.fieldTransform` (Optional)

Transform the (column) field key. Can be one of the following:

- `"snake"` - `userId` → `user_id`
- `"camel"` - `user_id` → `userId`
- `"pascal"` - `user_id` → `UserId`
- `"screaming snake"` - `user_id` → `USER_ID`

```json{7}
{
  "connections": {
    // ...
    "targets": [
      {
        // ...
        "fieldTransform": "camel" // [!code focus]
      }
    ]
  }
}
```

### `connections.targets.skipTypeAnnotations` (Optional)

Skip adding type annotations to the query. This is useful if you're using a library that doesn't
support type annotations. Usage:

```json{7}
{
  "connections": {
    // ...
    "targets": [
      {
        // ...
        "skipTypeAnnotations": true // [!code focus]
      }
    ]
  }
}
```

### `connections.keepAlive` (Optional)

True by default. If set to false, the connection will be closed after the query is executed. This
is not recommended, and should only be used if you're sure that the connection should be closed.

### `connections.enforceType` (Optional)

Controls how SafeQL enforces type annotations on your queries. Can be one of the following:

- `"fix"` (default) - Automatically fix type annotations when running ESLint with `--fix`
- `"suggest"` - Provide suggestions instead of auto-fix (requires manual acceptance in IDE)

```json
{
  "connections": {
    // ...
    "enforceType": "suggest" // [!code focus]
  }
}
```

### `connections.maxQueryVersions` (Optional)

A query that [chooses between fragments](/compatibility/postgres.js#choosing-between-fragments) has a version for each combination of its conditions, and SafeQL checks them all. This is how many versions of one query it checks, `64` by default.

A query with more versions is checked with one fragment changed at a time. Its result type isn't checked when one of the fragments changes it, such as an optional column. `0` skips queries that choose between fragments.

```json
{
  "connections": {
    // ...
    "maxQueryVersions": 256 // [!code focus]
  }
}
```

To change it for one query, write it in a comment inside the query:

```ts
sql`
  -- @safeql maxQueryVersions=256
  SELECT id FROM users ${name ? sql`WHERE name = ${name}` : sql``}
`;
```

### `connections.inferLiterals` (Optional)

Controls how SafeQL infer literals in your queries. By default, SafeQL will infer all of the string literals.

You can control this behavior by setting the `inferLiterals` option:

- `true` - infer all literals
- `false` - don't infer any literals
- `["string", ...]` - infer only the specified literals

For example:

```json
{
  "connections": {
    // ...
    "inferLiterals": true // [!code focus]
  }
}
```

### `connections.overrides.types` (Optional)

::: info

Please note that SafeQL won't actually parse the type, since SafeQL runs only in the tooling system (i.e, not in runtime).

:::

Override the default type mapping. For example, if you want to use [`LocalDate`](https://js-joda.github.io/js-joda/manual/LocalDate.html) instead of `Date` for the `date` type, you can use the following:

```json
{
  "connections": {
    "overrides": {
      "types": {
        "date": "LocalDate"
      }
    }
  }
}
```

Sometimes, the TypeScript type of the parameter (sql variable) is not the same as the type of the result. For example:

```ts
import postgres from "postgres";
import { sql } from "./sql";

function run(value: postgres.Parameter<LocalDate>) {
  const result = sql<{ date: LocalDate }>`SELECT ${value}`;
  // ...
}
```

In this case, you can use the following syntax:

```json
{
  "connections": {
    "overrides": {
      "types": {
        "date": {
          // the type of the parameter (can be a regex or a glob pattern)
          "parameter": "Parameter<LocalDate>",
          // the generated type
          "return": "LocalDate"
        }
      }
    }
  }
}
```

Leave out `return` to keep the type SafeQL infers for results.

A plain `string` in a query is accepted for every type SafeQL returns as `string`, such as `uuid`, `bigint` and `numeric`. If your code has its own type for one of them, name it, and a plain `string` is an error. Use the PostgreSQL name of the type, such as `int8` for `bigint`. Naming a domain does the same for its base type, because PostgreSQL doesn't tell the two apart in a comparison:

```json
{
  "connections": {
    "overrides": {
      "types": {
        "uuid": "Uuid"
      }
    }
  }
}
```

```ts
type Uuid = string & { readonly __brand: "Uuid" };

const find = (id: Uuid) => sql`SELECT name FROM users WHERE public_id = ${id}`;
```

With Prisma, a `string` for a `uuid` is always an error, because Prisma sends it as text and PostgreSQL refuses it. Write `${id}::uuid`. The Slonik plugin asks for `sql.uuid(id)`.

To override an array type, use its PostgreSQL name, which starts with an underscore: `_numeric` is `numeric[]`. The key `enum[]` sets the type of every array of an enum in query results. It doesn't apply to values you pass to a query, and an override for one array type, such as `_mood`, wins over it:

```json
{
  "connections": {
    "overrides": {
      "types": {
        "enum[]": "string",
        "_mood": "Mood[]"
      }
    }
  }
}
```

### `connections.overrides.columns` (Optional)

::: info

While SafeQL generally succeeds in inferring column types, it sometimes cannot, particularly with `JSONB` columns where the type is not explicitly defined. Additionally, there may be scenarios where you want to enforce a specific type for a column.

:::

::: tip

A column that is checked against a JSON Schema is typed without an override. See [JSON columns with a JSON Schema](#json-columns-with-a-json-schema).

:::

```json
{
  "connections": {
    "overrides": {
      "columns": {
        "table_name.column_name": "CustomType"
      }
    }
  }
}
```

#### JSON columns with a JSON Schema

If a `CHECK` constraint matches a `json` or `jsonb` column against a JSON Schema with the [pg_jsonschema](https://github.com/supabase/pg_jsonschema) extension, SafeQL reads the column's type from the schema. There is nothing to configure:

```sql
CREATE TABLE member (
  id int PRIMARY KEY,
  profile jsonb NOT NULL CHECK (jsonb_matches_schema('{
    "type": "object",
    "properties": { "name": { "type": "string" }, "age": { "type": "integer" } },
    "required": ["name"]
  }', profile))
);
```

```ts
sql<{ profile: { name: string; age?: number } }>`SELECT profile FROM member`;
```

- The constraint can also be on a domain, with `VALUE` in place of the column. It can add more conditions with `AND`, and let `NULL` through with `profile IS NULL OR …`.
- SafeQL reads `type`, `properties`, `required`, `items`, `enum`, `const`, `anyOf`, `oneOf`, `allOf`, and a `$ref` to `$defs` or `definitions` in the same schema. Any part it can't type is `any`.
- Give each schema a `type`. Without one, `properties` alone lets any string or number through, so the type is `any`. A `jsonb_typeof(profile) = 'object'` next to the schema doesn't replace it.
- An object that only has `additionalProperties` is `any`, and keys outside `properties` don't show up in the type.
- `other || profile` has a type only when the schema of `profile` has `"additionalProperties": false`. Without it, a key outside the schema can replace a key of `other`, so the type is `any`.
- A constraint over two columns is not read. Neither are draft 4 schemas, nor constraints added with `NOT VALID`.
- A definition that refers to itself is `any` where it repeats, and in a very large definition the definitions it refers to are `any`.
- A key read with `->` or `#>` gets its type from the schema too. With `->>` or `#>>` it is a `string`, which is `| null` when the key can be missing or null.
- A key outside `properties` is `null` when it is read with `->` or `#>` and the schema has `"additionalProperties": false` without `patternProperties`. Otherwise it is `any`.
- Nested keys follow `fieldTransform`, like the keys of `jsonb_build_object`.
- `overrides.columns` and `overrides.types` win over the schema. A type override does not apply to a key the schema forbids, since that read is always `null`.
