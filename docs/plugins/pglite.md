---
layout: doc
---

# @ts-safeql/plugin-pglite

Check your queries without a PostgreSQL server. SafeQL applies your [`migrationsDir`](/api/#connections-migrationsdir) to [PGlite](https://pglite.dev), which is PostgreSQL running inside Node.js, and checks your queries against it. You don't need Docker or a connection URL, on your machine or in CI.

## Installation

```bash
pnpm add -D @ts-safeql/plugin-pglite @electric-sql/pglite
```

Keep all your SafeQL packages on the same version, 6.2 or later.

## Usage

```js
import safeql from "@ts-safeql/eslint-plugin/config";
import pglite from "@ts-safeql/plugin-pglite";
import { defineConfig } from "eslint/config";

export default defineConfig(
  // ...
  safeql.configs.connections({
    migrationsDir: "./migrations",
    plugins: [pglite()],
    targets: [{ tag: "sql" }],
  }),
);
```

The database lives in memory. SafeQL builds it again when a migration changes, unless you turn off [`watchMode`](/api/#connections-watchmode-optional).

Migrations must be `.sql` files with plain SQL, unless another plugin runs them. To use a `pg_dump --schema-only` file, first remove its lines that start with `\`, such as `\restrict`, because only `psql` understands them.

To check queries against your Kysely migrations, add the [Kysely plugin](/compatibility/kysely) as well:

```js
plugins: [pglite(), kysely()],
```

## PostgreSQL version

The version of `@electric-sql/pglite` you install decides the PostgreSQL version. Pick the one closest to your production database.

| `@electric-sql/pglite` | PostgreSQL |
| ---------------------- | ---------- |
| 0.5.12 to 0.5.17       | 18         |
| 0.6                    | 19         |

## Extensions

Your migrations can create any extension that PGlite comes with, such as `citext`, `pg_trgm`, `pgcrypto` and `uuid-ossp`.

PGlite publishes other extensions as separate packages. Install the package and add it to `extensions`:

```bash
pnpm add -D @electric-sql/pglite-pgvector
```

```js
pglite({ extensions: ["@electric-sql/pglite-pgvector"] });
```

## Options

| Option       | Type       | Required | Description                                                     |
| ------------ | ---------- | -------- | --------------------------------------------------------------- |
| `extensions` | `string[]` | No       | Packages of extensions that don't come with PGlite (see above). |
