---
layout: doc
---

# SafeQL :heart: Kysely

SafeQL is compatible with [Kysely](https://kysely.dev). It validates Kysely's
[`sql` template tag](https://kysely.dev/docs/recipes/raw-sql) against your real database, and
can build the shadow database directly from your Kysely (TypeScript) migrations.

::: warning EXPERIMENTAL
The Kysely plugin is experimental and may change in future releases.
:::

## Scope

SafeQL validates the **raw SQL** in your Kysely code, in two forms:

- **Default mode:** raw `sql` tags that are whole queries (`` sql<T>`...` ``), including the Kysely `sql`
  expressions interpolated inside them (`sql.ref`, `sql.val`, `sql.lit`, `sql.join`, …).
- **Builder mode (`builder: true`):** the **partial raw `sql` fragments embedded in a fluent
  builder chain** — ``.select(sql`...`.as("x"))``, ``.where(sql`...`)``,
  ``.set({ name: sql`...` })``. SafeQL compiles the whole chain through those fragments and
  validates the resulting SQL against the database.

A _pure_ builder query (no raw `sql`) is left to Kysely's own types — SafeQL doesn't re-check it.

## Installation

```bash
npm install -D @ts-safeql/plugin-kysely
```

The plugin uses your project's `kysely`, version 0.28 or later. Running TypeScript migrations
(`migrationsDir`) additionally needs `tsx` installed in your project — it's declared as an optional peer
dependency and only loaded when migrations run.

## Using the Kysely Plugin

```js
// eslint.config.js
import safeql from "@ts-safeql/eslint-plugin/config";
import kysely from "@ts-safeql/plugin-kysely";
import { defineConfig } from "eslint/config";

export default defineConfig(
  // ...
  safeql.configs.connections({
    databaseUrl: "postgres://user:pass@localhost:5432/db",
    plugins: [kysely()],
  }),
);
```

The plugin decides on its own which `sql` tags are [whole queries](#which-tags-are-queries). Only
those are validated; fragments are skipped.

```typescript
import { sql } from "kysely";

// Validated against the database; the result row type is checked against <T>.
const rows = await sql<{ id: number; name: string }>`SELECT id, name FROM person`.execute(db);

// Wrong type → reported (and auto-fixed with `--fix`)
const bad = await sql<{ id: string }>`SELECT id FROM person`.execute(db);
//                       ~~~~~~~~~~
// Error: Incorrect type annotation. Expected: { id: number }
```

### Which tags are queries

- A tag you run is a query: `.execute()` or `.compile()`, directly or through a variable.
- A tag written inside something else is a fragment: interpolated into another tag, named with
  `.as()`, or passed to a function or a builder method.
- For any other tag, such as one you return from a function, export, or keep in an object, a class
  field or a variable, SafeQL looks at how the SQL starts, after any comments. It is a query when it
  starts with `select`, `insert`, `update`, `delete`, `with`, `merge` or `values`, and a fragment otherwise.

```typescript
// Queries
const findAll = () => sql<{ id: number }>`SELECT id FROM person`;

// Fragments
const hasBio = sql<SqlBool>`bio is not null`;
const fullName = () => sql<string>`first_name || ' ' || last_name`;
```

A subquery that a helper returns or a variable holds without parentheses is checked as a query of its
own, so it is reported when it uses a table of the query around it. Write `` sql`(select ...)` `` to
have it treated as a fragment.

A query is skipped when it interpolates something SafeQL can't read: a builder query, a `RawBuilder`
parameter, a fragment held in a `let`, `db.dynamic.ref()`, a value that may be a fragment
(``${at ?? sql`now()`}``), or a `sql.join()` list that is empty or built at runtime.

## Builder mode — linting embedded raw `sql` (opt-in)

Enable `builder: true` to also lint the raw `sql` fragments you embed inside fluent builder
chains. SafeQL compiles the whole chain (through the fragments) and validates the resulting SQL.

```js
// eslint.config.js
import safeql from "@ts-safeql/eslint-plugin/config";
import kysely from "@ts-safeql/plugin-kysely";
import { defineConfig } from "eslint/config";

export default defineConfig(
  // ...
  safeql.configs.connections({
    databaseUrl: "postgres://user:pass@localhost:5432/db",
    plugins: [kysely({ builder: true })],
  }),
);
```

```typescript
import { sql, type SqlBool } from "kysely";

// The embedded raw sql is validated against the schema:
db.selectFrom("person")
  .select(sql<string>`upper(first_name)`.as("shout"))
  .execute();
db.selectFrom("person")
  .select("id")
  .where(sql<SqlBool>`bio is not null`)
  .execute();

// Caught — the embedded raw sql references a column that doesn't exist:
db.selectFrom("person")
  .select(sql<string>`upper(nonexistent)`.as("x"))
  .execute();
//                                          ~~~~~~~~~~~~~~~~~~~ column "nonexistent" does not exist

// A pure builder query (no raw sql) is left to Kysely's own types — not re-checked here.
db.selectFrom("person").select("id").execute();
```

Chains whose embedded sql isn't statically reconstructible (a dynamic identifier via
`sql.ref(someVar)`, a `select((eb) => …)` callback, a runtime-built fragment, a spread in
`.values()`) are skipped rather than guessed. Runtime values interpolated into a fragment
(`` sql`id > ${x}` ``) or set beside one (``.set({ name, bio: sql`upper(${bio})` })``) are bound
parameters. PostgreSQL infers their types, so SafeQL doesn't compare them with your TypeScript types.

A fragment held in a `const` (`` const hasBio = sql`bio is not null` ``) is read as if it were written in
the chain. A chain is skipped when one of its methods gets a fragment from a `let`, a parameter or a helper.

The builder is recognized by its **type** — any `Kysely` or `Transaction` value, under any name
(`db`, `client`, a `trx` callback parameter, a `this.db` field). A root whose type SafeQL can't
see (e.g. an `any`-typed instance) is skipped rather than guessed.

The schema of `.withSchema()` is applied when it is part of the chain, or when the chain starts from a
variable declared as `const appDb = db.withSchema("app")`. It isn't known for a class field, for a
variable with more calls after `.withSchema()`, or for the `trx` of `appDb.transaction()`. Call
`.withSchema("app")` in the chain there. A chain that starts from a `let` declared with `.withSchema()`
is skipped.

## Building the database from Kysely migrations

Instead of pointing SafeQL at a live database, you can let it build a throwaway **shadow
database** from your Kysely migrations. The plugin runs your TypeScript migration files (via
[`Migrator`](https://kysely.dev/docs/migrations)) before validating queries:

```js
// eslint.config.js
import safeql from "@ts-safeql/eslint-plugin/config";
import kysely from "@ts-safeql/plugin-kysely";
import { defineConfig } from "eslint/config";

export default defineConfig(
  // ...
  safeql.configs.connections({
    migrationsDir: "migrations", // your Kysely migration files (up/down)
    plugins: [kysely()],
  }),
);
```

```typescript
// migrations/0001_init.ts
import { Kysely } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("person")
    .addColumn("id", "integer", (col) => col.primaryKey().generatedAlwaysAsIdentity())
    .addColumn("name", "text", (col) => col.notNull())
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("person").execute();
}
```

Migrations run in alpha-numeric filename order. TypeScript migration files are loaded directly —
no build step required.

## CamelCasePlugin

If you create your database with Kysely's `CamelCasePlugin` (camelCase in TypeScript, snake_case in the
database), set `camelCase: true`:

```js
safeql.configs.connections({
  databaseUrl: "postgres://user:pass@localhost:5432/db",
  plugins: [kysely({ builder: true, camelCase: true })],
});
```

If you give options to `CamelCasePlugin`, give the same ones here, such as
`camelCase: { underscoreBeforeDigits: true }`.

**With the option**, `CamelCasePlugin` itself renames the names in builder chains, in `sql.ref()`,
`sql.id()` and `sql.table()`, in your Kysely migrations and in the results. The text of a `sql` tag is
sent as you wrote it, so it keeps the database's names:

```typescript
// first_name (DB) → firstName (TypeScript)
const rows = await sql<{ firstName: string }>`SELECT first_name FROM person`.execute(db);

db.selectFrom("person")
  .select(["firstName", sql<string>`upper(first_name)`.as("loudName")])
  .execute();

// Caught — the text of a sql tag is not renamed:
db.selectFrom("person")
  .select(sql<string>`upper("firstName")`.as("loudName"))
  .execute();
//                                          ~~~~~~~~~~~~~~~~~~~~~~~ column "firstName" does not exist
```

It applies to every Kysely query of the connection, however the database reaches it. The result of a
raw query run on `db.withoutPlugins()` is still expected in camelCase. Don't set it for a database
without `CamelCasePlugin`: correct snake_case row types would be reported.

For Kysely queries, the option replaces a `fieldTransform` set in `targets`.

**Without the option**, builder chains are skipped when a file of your TypeScript project imports
`CamelCasePlugin`, because their names don't match the database. Raw `sql` queries are still checked.

## Types your driver parses

Kysely returns values as its driver does. When your project creates its database with `PostgresDialect`, the plugin gives `point`, `circle` and `interval` the types that [`node-postgres` returns](/compatibility/node-postgres#types-node-postgres-parses):

```typescript
const rows = await sql<{ spot: { x: number; y: number } }>`SELECT spot FROM place`.execute(db);
```

It also types an array of an enum as `string`, because `node-postgres` returns it as text, such as `"{sad,happy}"`, and `numeric[]` as `number[]`, even when it is nested or an item can be null. Other built-in arrays it returns as text, such as `citext[]`, `name[]`, `xml[]` and `daterange[]`, are `string` too. An array of a domain or of a composite type is also returned as text, but SafeQL types it as a list, so set its type in `overrides.types`.

The plugin looks for an import of `PostgresDialect` in the files of your TypeScript project. With another dialect, or when another package creates the database, `point`, `circle` and `interval` are `string`. With `PGliteDialect`, if the same process creates your enum types and queries them, set `"enum[]": "string"` yourself. To use another type, such as `IPostgresInterval` for `interval`, set it in [`overrides.types`](/api/#connections-overrides-types-optional), which always wins.

## Generating the `Database` interface

SafeQL checks the `<T>` you write against the real result; it doesn't generate Kysely's
`Database` type. To keep that type in sync with your schema, use
[kysely-codegen](https://github.com/RobinBlomberg/kysely-codegen) or another generator from
[Kysely's "Generating types" docs](https://kysely.dev/docs/generating-types).

## Support Matrix

Legend: `✅` supported, `⚠️` partial support, `❌` unsupported, `➖` not applicable.

| Library syntax                                                             | Support | Notes                                                                                          |
| -------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------- |
| `` sql<T>`...` `` (standalone / `.execute()` / `.compile()`)               | ✅      | Validated as a query; row type checked against `<T>`                                           |
| `sql.val(...)` / plain `${value}`                                          | ✅      | Bound parameter                                                                                |
| `sql.ref(...)`, `sql.id(...)`, `sql.table(...)`                            | ✅      | Inlined as quoted identifiers (static values only)                                             |
| `sql.lit(...)`                                                             | ✅      | Inlined as a SQL literal                                                                       |
| `sql.raw(...)`                                                             | ⚠️      | Inlined when the argument is a static string; otherwise the query is skipped                   |
| `sql.join([...])`                                                          | ✅      | Expanded to positional placeholders (static arrays)                                            |
| Nested/embedded `` sql`...` `` fragments                                   | ✅      | Inlined into the outer query                                                                   |
| ``sql`...`.as("alias")`` (selection fragment)                              | ⚠️      | Intentionally skipped — not a standalone query                                                 |
| Raw `sql` embedded in a builder (`.select(sql`…`.as())`, `.where(sql`…`)`) | ⚠️      | Opt-in with `builder: true`; the chain is compiled through its fragments and the SQL validated |
| Pure fluent builder (no raw `sql`)                                         | ➖      | Not re-checked — left to Kysely's own types                                                    |
