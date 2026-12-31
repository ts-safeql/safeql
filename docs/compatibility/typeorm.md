---
layout: doc
---

# SafeQL :heart: TypeORM

SafeQL is compatible with [TypeORM](https://typeorm.io). The TypeORM plugin checks the raw SQL and the query builder chains you run through TypeORM against your database, and can build that database from your TypeORM migrations.

## Installation

```bash
npm install -D @ts-safeql/plugin-typeorm
```

The plugin uses the `typeorm` installed in your project, version 0.3 or later. To check the query builder, or to build the database from migrations, install `tsx` 4.22 or later as well.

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

You don't need any `targets`. The plugin finds the queries by their types, whatever your variables are called. This needs `projectService: true` in your parser options, as in [Getting started](/guide/getting-started). Without it, no query is checked.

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

## Checking the query builder

Set `dataSource` to the file that exports your `DataSource`, relative to the nearest `package.json`:

```js
plugins: [typeorm({ dataSource: "src/data-source.ts" })],
```

SafeQL then checks the chains you write with `createQueryBuilder`:

```typescript
members.createQueryBuilder("m").where("m.age > 18").getMany();
// column m.age does not exist

members.createQueryBuilder("m").select("COUNT(*)", "total").getRawOne<{ total: number }>();
// the query returns { total: string }
```

When the SQL depends on a condition with `? :`, SafeQL checks both sides:

```typescript
members
  .createQueryBuilder("m")
  .where(isNew ? "m.visits = 1" : "m.age > 18")
  .getMany();
// column m.age does not exist
```

Conditions in brackets are checked too, also when the brackets come from a function or a constant:

```typescript
members
  .createQueryBuilder("m")
  .where(
    new Brackets((qb) => {
      qb.where("m.visits = 1").orWhere("m.age > 18");
    }),
  )
  .getMany();
// column m.age does not exist
```

It also finds an entity column that your database doesn't have, an insert without a required column, and an upsert on columns that aren't unique.

SafeQL loads the data source file and your entities, and has your own TypeORM build each query. It never connects with that data source, so your naming strategy, prefix and schema apply without more setup. Loading the file must not need a running service. If it reads environment variables, set them where you run ESLint.

This runs the code of those files each time you lint, so use it only on code you trust.

SafeQL checks the queries on the `entities` that your data source lists, and skips those on other entities. If the list is empty, for example because NestJS fills it with `autoLoadEntities`, SafeQL uses the entities that your queries import. A relation that is given by name, such as `@ManyToOne("Team")`, then needs a list that includes `Team`.

An `EntitySchema` works too. Export it from the file that declares its type, so that SafeQL can tell which schema a `Repository<Member>` reads:

```ts
export interface Member {
  id: number;
  age: number;
}

export const MemberSchema = new EntitySchema<Member>({
  name: "member",
  columns: { id: { type: "int", primary: true }, age: { type: "int" } },
});
```

If the schema has a `target` class and your data source lists it, it can be in another file.

Give each schema its own type. When two schemas share one, SafeQL can check a `Repository<Member>` against the wrong table, for example in a class that gets the repository in its constructor.

A condition can also be a function that sets its own values, so you can share it between queries:

```ts
const joinedAfter = (date: Date) => (qb: SelectQueryBuilder<Member>) => {
  qb.setParameters({ date });
  return `${qb.alias}.joinedAt > :date`;
};

members.createQueryBuilder("m").where(joinedAfter(date)).getMany();
```

SafeQL reads such a function when it only has constants, calls on `qb`, and a `return` of its SQL. The SQL is a string or a template. It can use a helper that returns one, such as `${isActive("m")}`, and a `? :`. A class field that holds a function has to be `readonly`.

SafeQL also checks a function that you add to a query from elsewhere, such as a parameter:

```ts
function onlyNew(query: SelectQueryBuilder<Member>) {
  query.andWhere(joinedAfter(date));
}
```

Here SafeQL doesn't know the rest of the query. Use `qb.alias` for the entity, as above. A function that reads a joined table, or a value that is set elsewhere, isn't checked. If it reads a `WITH` query that the rest adds, SafeQL reports a missing table.

This needs TypeORM 0.3.7 or later. A chain is checked when all of it is written in one place. SafeQL leaves these alone:

- A builder that is stored in a variable, for example to add a condition in an `if`. Only the [condition functions](#checking-the-query-builder) you add to it are checked.
- SQL that is only known when your code runs, such as `where(condition)`.
- A query with more than 64 versions, because of its `? :` choices.
- SQL from a helper when SafeQL can't work out which side its argument leads to, such as `name.includes(".") ? name : other`.
- A mistake that needs a combination of `? :` choices, because the combination may never happen. SafeQL reports a side when it fails with every other choice.
- The type of a value, such as a string for `:id` in `where("m.id = :id", { id: name })`. SafeQL checks the rest of the query.
- A missing column in an insert whose row comes from a variable, such as `values(rows)`. SafeQL checks the rest of the query.
- An entity from a built package that keeps its types in another folder than its code.
- Conditions in `new Brackets((qb) => ...)` that are added in an `if` or a loop.
- Subqueries in a callback of another method than `where()`, such as `leftJoin()`.
- `find()`, `save()` and the other repository methods.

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

It doesn't work with the [PGlite plugin](/plugins/pglite) yet.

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

If files in one folder use the query builder on both databases, pass both connections, each with its own `dataSource`:

```js
safeql.configs.connections([
  { databaseUrl: CATALOG_URL, plugins: [typeorm({ dataSource: "src/catalog/data-source.ts" })] },
  { databaseUrl: BILLING_URL, plugins: [typeorm({ dataSource: "src/billing/data-source.ts" })] },
]);
```

Each chain is then checked only in the database whose data source lists its entity. SafeQL can't tell which database a `query()` or `sql` is for: it checks `query()` only in the first one, and `sql` in both. Keep those in folders with one connection.

## What isn't checked

- Methods such as `find()` and `save()`, and the query builder chains [listed above](#checking-the-query-builder).
- SQL that is built when your code runs. SafeQL reads a string, a template without `${}`, or a constant that holds one.
- A `sql` tag with a function in `${}`, because TypeORM turns what it returns into SQL.
- Several statements in one `query()`.
- The values of a `query()` that gets them from a variable, such as `query("SELECT $1::int", values)`.
- A `query()` that gets its SQL from a tag of your own, such as ``query(...SQL`SELECT 1`)``.
- The type of the rows of `QueryRunner.query()` and of an entity's `query()`. Their SQL and values are checked.
- A method of your own that passes a string on to `query()`. If it is a tag, or takes a tagged query, add a [target](/api/#connections-targets-tag) for it.
