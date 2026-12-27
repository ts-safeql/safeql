---
layout: doc
---

# SafeQL :heart: TypeORM

SafeQL is compatible with [TypeORM](https://typeorm.io). The TypeORM plugin checks the raw SQL you run through TypeORM against your database, and can build that database from your TypeORM migrations.

## Installation

```bash
npm install -D @ts-safeql/plugin-typeorm
```

The plugin uses the `typeorm` installed in your project, version 0.3 or later. To build the database from migrations, install `tsx` as well.

## Setup

```js
// eslint.config.js
import safeql from "@ts-safeql/eslint-plugin/config";
import typeorm from "@ts-safeql/plugin-typeorm";
import { defineConfig } from "eslint/config";

export default defineConfig(
  // ...
  safeql.configs.connections({
    databaseUrl: "postgres://postgres:postgres@localhost:5432/my_app",
    plugins: [typeorm()],
  }),
);
```

You don't need any `targets`. The plugin finds the queries by their types, whatever your variables are called.

::: tip DEMO
Check out [@ts-safeql-demos/plugin-typeorm](https://github.com/ts-safeql/safeql/tree/main/demos/plugin-typeorm) for a working example.
:::

## Which queries are checked

`query()` and the `sql` tag of a `DataSource`, `EntityManager`, `Repository` and `QueryRunner`, and `query()` of an entity that extends `BaseEntity`:

```typescript
const members = await dataSource.query<{ id: number; name: string }[]>(
  "SELECT id, name FROM member WHERE id = $1",
  [id],
);

const [renamed, count] = await dataSource.sql<[{ id: number }[], number]>`
  UPDATE member SET name = ${name} WHERE id = ${id} RETURNING id
`;
```

SafeQL checks:

- **The SQL**, by preparing it on your database.
- **The type of the rows.** It is `Row[]`, and `[Row[], number]` for `UPDATE` and `DELETE`, where TypeORM also returns the number of rows.
- **The values**, in the array of `query()` and in the `${}` of the tag.

```typescript
dataSource.query("SELECT id FROM member WHERE id = $1", [name]);
//                                               ~ operator does not exist: integer = text
```

Columns get the types node-postgres returns. If your data source sets `parseInt8: true`, set the type of `bigint` columns yourself with [`overrides: { types: { int8: "number" } }`](/api/#connections-overrides-types-optional).

## Building the database from your migrations

Set [`migrationsDir`](/api/#connections-migrationsdir) to the folder of your migration classes instead of `databaseUrl`. SafeQL creates a database of its own and runs them with TypeORM's runner:

```js
safeql.configs.connections({
  connectionUrl: "postgres://postgres:postgres@localhost:5432/postgres",
  migrationsDir: "./src/migrations",
  plugins: [typeorm()],
});
```

SafeQL runs every migration class in the folder and its subfolders. If the folder has an `index` file that exports migrations, it runs only those.

The database is built once per ESLint run. If you have hundreds of migrations and that is too slow, use the `databaseUrl` of a database you already migrated.

In a monorepo, SafeQL creates one database per `package.json`. If one ESLint process lints all your packages, set [`databaseName`](/api/#connections-databasename-optional) and an absolute `migrationsDir` to share one between them. Don't share it between processes that run at the same time, as with Turborepo: each one builds the database again.

A migration's own queries run against an older schema than the one SafeQL checks against, so turn the rule off for those files:

```js
{ files: ["src/migrations/**"], rules: { "@ts-safeql/check-sql": "off" } }
```

Two limits:

- A migration can't import an entity file whose columns have no explicit type, such as `@Column() name: string`. Write `@Column("text")`, or move what the migration needs to another file.
- It doesn't work with the [PGlite plugin](/plugins/pglite) yet.

## Several databases

Give each folder the connection of its database:

```js
export default defineConfig(
  // ...
  {
    files: ["src/catalog/**/*.ts"],
    extends: [safeql.configs.connections({ databaseUrl: CATALOG_URL, plugins: [typeorm()] })],
  },
  {
    files: ["src/billing/**/*.ts"],
    extends: [safeql.configs.connections({ databaseUrl: BILLING_URL, plugins: [typeorm()] })],
  },
);
```

## What isn't checked

- The query builder, and methods such as `find()` and `save()`.
- SQL that is built when your code runs. SafeQL reads a string, a template without `${}`, or a constant that holds one.
- A `sql` tag with a function in `${}`, because TypeORM turns what it returns into SQL.
- Several statements in one `query()`.
- A `query()` that gets its SQL from a tag of your own, such as ``query(...SQL`SELECT 1`)``.
- The type of the rows of `QueryRunner.query()` and of an entity's `query()`. Their SQL and values are checked.
- A method of your own that passes a string on to `query()`. If it is a tag, or takes a tagged query, add a [target](/api/#connections-targets-tag) for it.
