---
layout: doc
---

# Migrate from v5 to v6

SafeQL 6 infers types with a new engine. Most annotations stay valid, and `eslint --fix` can rewrite the ones that changed. Rule option names stay the same, but some [glob patterns](#glob-patterns) match differently.

Follow the [steps](#steps), then look up what is left under [Errors to fix by hand](#errors-to-fix-by-hand). The rest of the page shows what changed, so you can tell a correction from a bug in your query.

## Use an AI agent

Give your agent this prompt. It links to this page as plain Markdown.

```text
Upgrade SafeQL from v5 to v6 in this repository.

Read https://safeql.dev/guide/migrating-to-v6.md and follow its steps in order.
Fix each remaining error as "Errors to fix by hand" describes.
Don't silence errors with eslint-disable, type assertions or overrides.

When lint and type checks pass, list:
- the annotations that gained "| null", and how the code now handles null
- the queries you changed
- anything you couldn't fix
```

Review the result yourself. A column that gained `| null` can reveal a bug your code already had.

## Steps

1. **Check Node.js.** v6 needs 22.12 or later:

   ```sh
   node --version
   ```

2. **Lint with v5 first**, and fix or commit what it reports. Everything reported later then comes from the upgrade.

3. **Remove `libpg-query`**, unless your own code imports it:

   ```sh
   npm uninstall libpg-query
   ```

4. **Upgrade every `@ts-safeql` package you use** to the same version, plugins included:

   ```sh
   npm ls | grep @ts-safeql
   npm install -D @ts-safeql/eslint-plugin@6
   ```

5. **Rewrite the annotations.** With `enforceType: "suggest"`, `--fix` leaves them alone and you apply each suggestion yourself:

   ```sh
   npx eslint . --fix
   ```

6. **Check types.** Code that reads a column that gained `| null` has to handle it:

   ```sh
   npx tsc --noEmit
   ```

7. **Review the diff** against the sections below.

## Errors to fix by hand

### Values that need a cast

PostgreSQL can't always tell the type of a value you pass. These queries fail at run time too, and v6 now reports them with one of these errors:

```text
could not determine data type of parameter $1
operator is not unique: unknown + unknown
could not determine polymorphic type because input has type unknown
```

Add a cast to the value:

```diff
- WHERE ${name} IS NULL
+ WHERE ${name}::text IS NULL

- SELECT jsonb_build_object('id', ${id})
+ SELECT jsonb_build_object('id', ${id}::int)

- SELECT ${a} + ${b}
+ SELECT ${a}::int + ${b}

- SELECT cardinality(${ids})
+ SELECT cardinality(${ids}::int[])
```

Prisma 6 and earlier send each value's type, so their raw queries don't need this. Prisma 7 sends values through a driver adapter without a type, so add the casts there too. SafeQL doesn't report a missing cast in Prisma's raw queries.

### Aliases named `ignore` or `respect`

SafeQL reads SQL the way PostgreSQL 19 does, so these two need `AS`. Without it, the error is `syntax error at or near "ignore"`.

```diff
- SELECT 1 ignore
+ SELECT 1 AS ignore
```

### Two TypeScript versions

When SafeQL and the ESLint parser load different TypeScript versions, linting stops with:

```text
SafeQL loads TypeScript 6.0.3, but the ESLint parser loads a different version. Install a single version. "npm ls typescript" lists the installed ones.
```

See which versions are installed and what pulls each one in. This only reads:

```sh
npm ls typescript   # or: pnpm why typescript, yarn why typescript
```

Keep one TypeScript 5 or 6 in your `devDependencies`. With npm, also run `npm dedupe`. If a package still installs its own copy, pin yours with `overrides` in `package.json` (`pnpm.overrides` with pnpm, `resolutions` with Yarn), then run the command above again.

### Plugins you wrote

Plugin hooks no longer receive the TypeScript checker, so a v5 plugin can fail with `Cannot read properties of undefined`. Follow [Plugin authors](#plugin-authors).

## What else changed

- Every package ships as ES modules only. An `eslint.config.cjs` file keeps working.
- All packages share one version number.
- SafeQL reads SQL with its own parser, built from PostgreSQL's grammar. It supports PostgreSQL 18 and 19.
- SafeQL turns off prepared statements on a connection that a plugin creates, so it leaves none behind on the server.

The rest of this page shows the types that changed. Under each query, the `-` line is the type in v5 and the `+` line is the type in v6.

## Columns that are no longer nullable

v5 added `| null` to these columns, although they are never null:

```diff
  SELECT array_agg(first_name) FROM member GROUP BY role
- string[] | null
+ string[]

  SELECT created_at < now() FROM member
- boolean | null
+ boolean

  SELECT team.name FROM member LEFT JOIN team ON team.id = member.team_id
- string | null
+ string

  SELECT team.name FROM member LEFT JOIN team ON team.id = mentor_id
  WHERE team.id IS NOT NULL
- string | null
+ string

  SELECT id FROM (VALUES (1), (2)) AS t (id)
- number | null
+ number
```

- The first join always finds a team, since the foreign key can't be null. The second query drops the members without one.
- A value you pass is nullable only when its TypeScript type is.
- A materialized view keeps its old rows until you refresh it. Refresh it after a change that makes one of its columns non-null.
- With the `nullAsOptional` option, only nullable columns are optional.

## Columns that are now nullable

These columns could already be null at run time, and v5 missed it:

```diff
  SELECT lower(middle_name) FROM member
- string
+ string | null

  SELECT middle_name LIKE 'a%' FROM member
- boolean
+ boolean | null

  SELECT active AND true FROM member
- boolean
+ boolean | null

  SELECT '{}'::jsonb ->> 'name'
- string
+ string | null

  WITH x AS (SELECT team.* FROM member LEFT JOIN team ON team.id = mentor_id)
  SELECT * FROM x
- { id: number; name: string }
+ { id: number | null; name: string | null }

  MERGE INTO team USING member ON team.id = team_id
  WHEN NOT MATCHED BY SOURCE THEN DELETE
  RETURNING member.first_name
- string
+ string | null
```

Three more cases depend on your database:

- **Operators from an extension or your own schema**, since SafeQL can't tell whether they return null.
- **Columns of foreign tables**, since the other server doesn't enforce their constraints.
- **Columns of a parent table**, when a child table dropped the not-null constraint.

## Types that changed

### Column types

v6 gives each column the type the database driver returns:

| PostgreSQL type                                  | v5      | v6     |
| ------------------------------------------------ | ------- | ------ |
| money                                            | number  | string |
| bit                                              | boolean | string |
| varbit, xml, name, tsvector, tsquery             | unknown | string |
| point, box, circle and the other geometric types | unknown | string |
| ranges and multiranges                           | unknown | string |
| regclass, regtype and the other reg types        | unknown | string |
| oid                                              | unknown | number |

node-postgres parses `point`, `circle` and `interval` into objects, so set their types if you use it directly, as [node-postgres](/compatibility/node-postgres#types-node-postgres-parses) shows. The Kysely plugin does this for you when your project imports `PostgresDialect`.

To keep a v5 type, set it in [`overrides.types`](/api/#connections-overrides-types-optional):

```ts
overrides: {
  types: { money: "number" },
}
```

### Values you select

With most drivers, a parameter selected on its own comes back as text because the driver sends it without a type. SafeQL types the first example as `number` for Prisma, but its runtime value depends on how Prisma connects; see [Prisma](/compatibility/prisma#numbers-without-a-column). Add a cast to get the type you want:

```diff
  SELECT ${id}
- number | null
+ string

  SELECT ${id}::int
- number | null
+ number
```

### Functions

v5 had these wrong, or left them unknown:

```diff
  SELECT nullif(first_name, 'x') FROM member
- boolean
+ string | null

  SELECT string_agg(first_name, ',') FROM member
- unknown | null
+ string | null

  SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY id) FROM member
- unknown | null
+ number | null

  SELECT array_agg(ROW(id, first_name)) FROM member
- unknown[] | null
+ string | null
```

## JSON values

Inside JSON, the driver returns dates as strings and every number as a number. JSON built from a table row now lists its columns:

```diff
  SELECT jsonb_build_object('at', created_at) FROM member
- { at: Date }
+ { at: string }

  SELECT jsonb_build_object('price', price) FROM member
- { price: string }
+ { price: number }

  SELECT to_jsonb(team) FROM team
- any | null
+ { id: number; name: string }

  SELECT jsonb_agg(team) FROM member
  LEFT JOIN team ON team.id = mentor_id GROUP BY role
- { id: number | null; name: string | null }[] | null
+ ({ id: number; name: string } | null)[]

  SELECT coalesce(
    (SELECT jsonb_build_object('id', id) FROM team WHERE id = ${id}),
    '{}'
  )
- { id: number }
+ { id?: number }
```

- PostgreSQL writes NaN and Infinity as strings inside JSON, although the type says number.
- A nullable JSON column is written `any` instead of `any | null`. TypeScript treats both the same.

## Transforms and overrides

- A [`transform`](/api/#connections-targets-transform-optional) pair matches a type as the error message prints it, such as `string | null`. Pairs written in v5's order, `null | string`, keep working.
- A transform template fills every `{type}` in it. v5 filled only the first one.
- Overrides for dates, bigint and numeric no longer apply inside JSON built in the query, since those values are plain strings and numbers there.
- An override for a built-in type no longer applies to a type of the same name in your own schema.

## Glob patterns

SafeQL now matches the glob patterns in `tag`, `wrapper` and `overrides.types` itself. Two things work differently:

- `*`, `?` and `**` also match `/`.
- Ranges such as `{1..3}` and `{a..c}` are no longer expanded. They match only that exact text.

Lists such as `{sql,query}` and groups such as `+(a|b)` work as before. A `tag` or `wrapper` that stops matching leaves its queries unchecked without an error, so look over your patterns:

```diff
- tag: "db{1..3}.sql"
+ tag: "db[1-3].sql"

- tag: 'clients["eu/west"].sql'
+ tag: 'clients\\["eu/west"\\].sql'
```

Brackets are a character class, so escape the ones you mean as text. To keep `*` from matching `/`, write `*([!/])`. A `{ regex: "…" }` pattern matches as before.

## Libraries

Queries from postgres.js, Slonik and Kysely are found as before. Upgrade their plugins together with the rest of SafeQL.

**Slonik** may report errors that v5 missed, for two reasons:

- v5 skipped a query that embeds a fragment holding a JSON value. v6 checks it.
- Zod schemas are checked against what Slonik returns. A count is `z.bigint()`, and a timestamp is `z.number()`.

**Kysely** fails when `migrationsDir` doesn't exist, as the built-in `.sql` runner does. v5 applied no migrations and went on.

**`@ts-safeql/generate`** gets no more releases. The ESLint rule doesn't need it.

## Plugin authors

Hooks no longer receive the TypeScript checker, because TypeScript 7 replaces its API. Four fields are gone from every hook: `checker`, `parser`, `tsNode` and `tsType`.

Ask type questions through `context.types` instead. It takes ESLint nodes:

```diff
  // onExpression
- context.tsTypeText
+ context.typeText

  // resolveQuery
- context.tsTypeText
+ context.types.getTypeText(context.node)
```

[The Plugin API](/guide/plugins#onexpression) lists every method.

If you still need the checker, read `context.unstable_typescript`. It can change with any TypeScript release, and it is null where there is no checker. In that case, return:

- `undefined` from `onTarget` and `onExpression`
- `"skip"` from `resolveQuery`

Other changes in `@ts-safeql/plugin-utils`:

- `isImportedFrom` takes one object: `isImportedFrom({ node, moduleName, exportName })`.
- `unwrap`, `isImportedFrom`, `isSymbolImportedFrom`, `getStaticValue`, `findInitializer` and `resolveAliasedSymbol` in `ast` are now methods of `ast.TypeScriptSymbolResolver`, which you build from a type checker. They take their arguments directly instead of one object.
- `getRootIdentifier`, `getBindingInitializer`, `getMethodName`, `getStringLiterals`, `getPropertyName`, `getMemberNames` and `getSymbolCandidates` are removed from `ast`. `ast.estree` is unchanged.
- `QuerySourceMapEntry` no longer has an `offset`.

Hook names, `definePlugin` and `PluginTestDriver` are unchanged.
