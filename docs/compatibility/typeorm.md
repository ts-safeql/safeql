---
layout: doc
---

# SafeQL :heart: TypeORM

SafeQL is compatible with [TypeORM](https://typeorm.io). The TypeORM plugin checks the raw SQL you
run through TypeORM against your database, and can build that database from your TypeORM migrations.

::: tip DEMO
Check out [@ts-safeql-demos/plugin-typeorm](https://github.com/ts-safeql/safeql/tree/main/demos/plugin-typeorm) for a working example.
:::

## Installation

```bash
npm install -D @ts-safeql/plugin-typeorm
```

The plugin uses the `typeorm` installed in your project.

## Building the database from your migrations

Point the plugin at the file that exports your `DataSource`. SafeQL creates a database of its own, runs
your migrations into it with TypeORM's own runner, and checks your queries against it:

```js
// eslint.config.js
import safeql from "@ts-safeql/eslint-plugin/config";
import typeorm from "@ts-safeql/plugin-typeorm";
import { defineConfig } from "eslint/config";

export default defineConfig(
  // ...
  safeql.configs.connections({
    connectionUrl: "postgres://postgres:postgres@localhost:5432/postgres",
    plugins: [typeorm({ dataSource: "src/data-source.ts" })],
  }),
);
```

`connectionUrl` names the server to create the database on, not your app's database.

The paths you give the plugin are absolute, or relative to the `package.json` nearest the linted file. In a
monorepo whose packages have their own `package.json`, use an absolute path:

```js
typeorm({ dataSource: path.join(import.meta.dirname, "packages/db/src/data-source.ts") });
```

SafeQL keeps the database and uses it the next time ESLint starts. It builds the database again when you add,
edit or remove a migration, and when the data source, a file they import or read, or an installed package they
use changes. It doesn't notice a changed environment variable of your shell, so drop the `safeql_…` database when
your migrations depend on one.

To check your queries against a database you already have, set `databaseUrl` instead of `connectionUrl`.

### Your data source file

SafeQL runs the file to read the migrations, entities, schema, naming strategy and table names from the
data source it exports, or from the options it exports. It runs the file as TypeORM's CLI does, so any code that sets
these options works:

```typescript
migrations: ["src/migrations/*.ts"];
migrations: [__dirname + "/migrations/*{.ts,.js}"];
migrations: [CreateMember1700000000000, AddTeam1700000000001];
migrations: Object.values(migrations); // import * as migrations from "./migrations"
```

The file and your migrations run offline, in a process of their own. Only the connection to SafeQL's
database is open, so they can't connect to your databases or call an API, and
`dataSource.initialize()` does nothing. A program they start, such as `psql`, isn't blocked. What they print
stays out of ESLint's output. They run in the folder of the file's `package.json`, so a relative glob and a
`.env` file are found there.

When the file throws, for example because an environment variable is missing, SafeQL reports the reason. It
stops a file that is still waiting for something after 30 seconds. To build the database without running the
file, list your migrations instead:

```js
typeorm({ migrations: ["src/migrations/*.ts"], schema: "app" });
```

When a glob matches no file, SafeQL stops with an error. That happens when `migrations` points at `dist/`
and your project isn't built, so list the source files in the plugin.

With `dataSource`, each of these options replaces the one of your data source:

| Option                | What it sets                                          |
| --------------------- | ----------------------------------------------------- |
| `migrations`          | the migration files, as paths or globs                |
| `schema`              | the schema TypeORM uses                               |
| `metadataTableName`   | the name of the `typeorm_metadata` table              |
| `migrationsTableName` | the name of the table that records the migrations run |

### How migrations run

SafeQL bundles your files with [Rolldown](https://rolldown.rs) and your `tsconfig.json`, so TypeScript, path
aliases, decorators and ES modules work without a build. Each migration runs in its own transaction, and one with
`transaction = false` runs outside one, so `CREATE INDEX CONCURRENTLY` works.

A migration can use its `queryRunner`, and your entities through `queryRunner.manager`. One that opens a
connection of its own, or calls `fetch`, fails with an error that names it.

As TypeORM does when your app connects, SafeQL creates the `uuid-ossp`, `citext`, `hstore`, `cube`, `ltree`,
`postgis`, `vector` or `btree_gist` extension when a migration needs it. It also creates your `schema` and
the `typeorm_metadata` table first. Any other extension has to be created by a migration.

A migration's queries run against the schema of its own time, not the one SafeQL checks against, so
turn `check-sql` off for your migration files:

```js
{ files: ["src/migrations/**"], rules: { "@ts-safeql/check-sql": "off" } }
```

### Several databases

List one connection per database, and give each the `names` your code uses for it. SafeQL checks each query
against the one database it belongs to:

```js
const connectionUrl = "postgres://postgres:postgres@localhost:5432/postgres";

const catalog = {
  connectionUrl,
  plugins: [typeorm({ dataSource: "src/catalog/data-source.ts", names: ["catalog"] })],
};

const billing = {
  connectionUrl,
  plugins: [typeorm({ dataSource: "src/billing/data-source.ts", names: ["billing"] })],
};

export default defineConfig(
  // ...
  safeql.configs.connections([catalog, billing]),
  {
    files: ["src/billing/**/*.ts"],
    extends: [safeql.configs.connections([billing, catalog])],
  },
);
```

The first of these that points to one database decides:

1. The name it is injected by: `@InjectDataSource("billing")`, `@InjectEntityManager("billing")` or
   `@InjectRepository(Invoice, "billing")`. A constant such as `BillingConnection.READER` works too.
2. The entity: a `Repository<Invoice>` belongs to the database whose data source lists `Invoice`.
3. The variable the query runs on, such as `billingDb.query()`.
4. The class it is in, when only one database is injected into it.
5. The folder: the first connection in the list. Change the order with ESLint's `files`, as above.

`names` match whole words in any case, so `"billing"` matches `readOnlyBillingDb` and `BILLING_READER`.
`@InjectDataSource()` without a name belongs to the connection that has `"default"` in its `names`.
Entities are read from your source files, so a glob that points at build output, such as
`dist/**/*.entity.js`, doesn't help to place a query.

SafeQL never picks a database by the tables a query names. A billing query that reads a catalog table is an
error, and the error says which database was used and why:

```typescript
constructor(@InjectDataSource("billing") private readonly db: DataSource) {}

this.db.query("SELECT title FROM book");
//                              ~~~~ relation "book" does not exist
//                                   Checked against "billing": it is injected with "billing".
```

SafeQL follows a query inside its own file, through constants, `manager`, `createQueryRunner()`,
`getRepository()` and `transaction()` callbacks. It doesn't look up what other files pass to a function, so
name such a parameter after its database, or let the folder decide. Entities defined with `EntitySchema` don't
decide either.

To check [your own tag](#your-own-tag) as well, add its target to each connection. It is checked against
the database of the `query()` it is passed to. A tag that only one connection lists belongs to that one.

## Checking raw SQL

The plugin checks `query()` and the `sql` tag when TypeScript says they come from TypeORM, whatever
your variables are called:

| Method               | `DataSource` | `EntityManager` | `Repository` | `QueryRunner` |
| -------------------- | ------------ | --------------- | ------------ | ------------- |
| `query(sql, values)` | ✅           | ✅              | ✅           | ✅            |
| `` sql`...` ``       | ✅           | ✅              | ✅           | ✅            |

```typescript
const members = await dataSource.query<{ id: number; first_name: string }[]>(
  "SELECT id, first_name FROM member WHERE id = $1",
  [id],
);

const renamed = await dataSource.manager.sql<[{ id: number }[], number]>`
  UPDATE member SET first_name = ${firstName} WHERE id = ${id} RETURNING id
`;
```

TypeORM returns an array of rows, so SafeQL expects `<Row[]>`. For `UPDATE` and `DELETE` it returns
the rows and the number of rows changed, so SafeQL expects `<[Row[], number]>`. Without `RETURNING` it
asks for no type, and accepts `[X[], number]` with any `X`. Columns get the types node-postgres
returns, so an `interval` is an object and a `numeric[]` is a `number[]`. An array node-postgres doesn't
parse, such as `citext[]` or an array of an enum, is a `string`.

With `parseInt8: true` in your data source, set the type of `bigint` columns yourself:

```js
{
  connectionUrl,
  plugins: [typeorm({ dataSource: "src/data-source.ts" })],
  overrides: { types: { int8: "number" } },
}
```

### Values

The values in the array you pass to `query()` are checked like the values of a tag: SafeQL reports a
value whose TypeScript type doesn't fit where `$1`, `$2`, … are used, and an array with more or fewer
values than the query has parameters. An object is sent as JSON, so it can go in a `json` or `jsonb`
column, and a `Buffer` can go in a `bytea` column. An optional value is sent as `NULL`.

```typescript
dataSource.query("SELECT id FROM member WHERE id = $1", [firstName]);
//                                               ~ operator does not exist: integer = text
```

A string fits every column TypeORM returns as a string, such as `uuid` and `bigint`, and an `interval`,
`point` or `circle`. To accept only [your own type](/api/#connections-overrides-types-optional) there, name
it in the overrides. A string is reported where the column is a `timestamptz`, `jsonb` or an enum. Cast it to the column's type:

```typescript
dataSource.query("SELECT id FROM member WHERE joined_at > $1::timestamptz", [since]);
```

An object is `jsonb`, so cast it for a function that takes only `json`, as in `json_each_text($1::json)`.

### Your own tag

To check a tag of your own that you pass to `query()`, add a target. `maxDepth` lets SafeQL find the tag
behind the `...`:

```js
{
  connectionUrl,
  plugins: [typeorm({ dataSource: "src/data-source.ts" })],
  targets: [{ wrapper: "*.query", maxDepth: 2 }],
}
```

```typescript
dataSource.query<[{ id: number }[], number]>(...SQL`DELETE FROM member RETURNING id`);
```

This also works for a class of yours that wraps the data source, when its method is called `query` and returns
what TypeORM's does. If it returns something else, add a target for it with a
[`transform`](/api/#connections-targets-transform-optional).

### What isn't checked

A `query()` method of your own class isn't checked, even when it calls TypeORM's, except for
[a tag](#your-own-tag) you pass to it.

`QueryRunner.query()` takes no type parameter, so SafeQL checks its SQL but not its result. The same goes
for the other `query()` methods in TypeORM versions where they take none.

SafeQL reads the SQL of `query()` from a string, a template literal without `${}`, or a constant
that holds one. It skips a query whose text is built at runtime, and a `sql` tag with a function in
`${}`, which TypeORM expands when it runs. Several statements in one `query()` without values run
in one go, which SafeQL can't check, so it skips them.
