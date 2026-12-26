---
layout: doc
---

# SafeQL :heart: Slonik

SafeQL is compatible with [Slonik](https://github.com/gajus/slonik). Its plugin checks the queries you build with Slonik's SQL helpers and the Zod schemas you give them, on Slonik's own `sql` and on tags you make with `createSqlTag()`.

## Using the Slonik Plugin (Experimental)

::: warning EXPERIMENTAL
The Slonik plugin is experimental and may change in future releases.
:::

```bash
npm install @ts-safeql/plugin-slonik
```

```js
// eslint.config.js
import safeql from "@ts-safeql/eslint-plugin/config";
import slonik from "@ts-safeql/plugin-slonik";
import { defineConfig } from "eslint/config";

export default defineConfig(
  // ...
  safeql.configs.connections({
    databaseUrl: "postgres://user:pass@localhost:5432/db",
    plugins: [slonik()],
  }),
);
```

The Slonik plugin defaults schema mismatches to suggestions instead of autofix.
If you want `--fix` to correct the schema automatically, set `enforceType: "fix"` in the connection config.

Schemas are checked against what Slonik's default type parsers return: `bigint` for `int8` and `count(*)`, `number` for `numeric`, timestamps and intervals, and `string` for `date`. An array of an enum is a `string`, because Slonik returns it as text, such as `"{sad,happy}"`. SafeQL doesn't know the fields of a range, `point`, `circle` or `json` column, so it accepts any schema for them. If your pool or your tag uses its own `typeParsers`, describe them with [`overrides.types`](/api/#connections-overrides-types-optional).

### Zod Schema Validation

SafeQL validates your Zod schemas against the actual query results:

```typescript
import { z } from "zod";
import { sql } from "slonik";

// Wrong field type → suggestion by default
const query = sql.type(z.object({ id: z.string() }))`SELECT id FROM users`;
//                                   ~~~~~~~~~~
// Error: Zod schema does not match query result.
//        Expected: z.object({ id: z.number() })

// Correct ✅
const query = sql.type(z.object({ id: z.number() }))`SELECT id FROM users`;
```

A schema is correct when it names the columns the query returns and each field accepts its column's value. For an enum column that is `z.enum([...])` with its labels, a union of `z.literal`s, or `z.string()`. A schema that changes values, such as `z.number().transform(String)`, is judged by the value it receives, and `z.looseObject()`, `.catchall()` and `z.record()` accept columns they don't name when the values fit. With Zod 4, SafeQL does not check a `z.coerce` or `z.preprocess()` field, because Zod types it as accepting any value.

::: warning Arrays of ranges
Slonik returns an array of a range as text, such as `'{"[1,5)"}'`, but SafeQL expects an array schema, which fails on real rows. Until you add a type parser for it, tell SafeQL that the array is a string. PostgreSQL names the array type after its element type, with a leading underscore:

```js
safeql.configs.connections({
  // ...
  plugins: [slonik()],
  overrides: { types: { _int4range: "string" } },
});
```

:::

A fix changes only the fields that are wrong. A field that only lacks `null` gets `.nullable()` and keeps its checks:

```typescript
sql.type(z.object({ id: z.string(), bio: z.string().max(200) }))`SELECT id, bio FROM users`;
// is fixed to
sql.type(z.object({ id: z.number(), bio: z.string().max(200).nullable() }))`SELECT id, bio FROM users`;
```

Any other wrong or extra field must be a plain `z.…` call written in place, such as `z.string()` or `z.array(z.number())`. If one of them is not, for example because it has a check, a custom message or a shared schema, SafeQL reports the mismatch without a fix. Adding or removing a field puts a multi-line object on one line, so SafeQL doesn't offer that for an object that contains a comment.

Schemas written with `zod/mini` are checked the same way, and a fix uses its functions, such as `z.nullable(z.string())`.

### Tags Made With `createSqlTag()`

A tag is recognized by its type, so it works in the file that makes it, in files that import it, and as a function parameter or a class property. A `sql.typeAlias` query is checked against the Zod schema you declared for the alias:

```typescript
// sql.ts
export const sql = createSqlTag({
  typeAliases: { id: z.object({ id: z.number() }) },
});

// users.ts
import { sql } from "./sql";

const query = sql.typeAlias("id")`SELECT name FROM users`;
// Error: Zod schema does not match query result.
//        Expected: z.object({ name: z.string() })

// Correct ✅
const query = sql.typeAlias("id")`SELECT id FROM users`;
```

SafeQL reports a mismatch with an alias without a fix, because other queries may use the same schema.

### Fragment Embedding

Fragment variables are automatically inlined:

```typescript
const where = sql.fragment`WHERE id = 1`;
const query = sql.unsafe`SELECT * FROM users ${where}`;
// Analyzed as: SELECT * FROM users WHERE id = 1
```

A query inside another query is inlined the same way. A query is skipped when part of its SQL comes from elsewhere, such as a function call or a parameter. The same goes for a fragment or query in a variable declared with `let`, because it may be reassigned. Declare it with `const` to have it checked.

A plain value in a fragment or a list is typed like one written directly in the query, and SafeQL reports any value whose type differs from its column's. Examples are a `string` against a `uuid`, enum, `date` or `timestamptz` column, a `number` against `text`, and an `any` against `int`. A value of two types, such as `string | number`, reports that union types must result in the same PostgreSQL type. The query's Zod schema and null values are checked too, as they are without a fragment. Use the helper for the column's type, or a cast:

```typescript
const where = sql.fragment`WHERE public_id = ${id}`;
const query = sql.unsafe`SELECT * FROM users ${where}`;
// Error: operator does not exist: uuid = text

// Correct ✅
const where = sql.fragment`WHERE public_id = ${sql.uuid(id)}`;
const where = sql.fragment`WHERE public_id = ${id}::uuid`;
```

### Choosing Between Fragments

A query that picks a fragment with `? :`, `&&`, `||` or `??` is checked in every version it can have. When the versions return different columns, the Zod schema has to accept each of them, with an optional field or a `z.union`:

```typescript
const User = z.object({ id: z.number(), name: z.string().optional() });

const query = sql.type(User)`
  SELECT id ${full ? sql.fragment`, name` : sql.fragment``} FROM users
`;
```

An error that only some versions have is reported with the condition that leads to it, such as ``column "nam" does not exist (when `full`)``. [`maxQueryVersions`](/api/#connections-maxqueryversions-optional) limits how many versions of one query are checked.

### Optional Filters

`sql.and` and `sql.or` are checked with every filter present. In `sql.and`, `OR TRUE` marks a filter that may be left out, so SafeQL doesn't rely on it to decide that a column is never `null`:

```typescript
const query = sql.type(z.object({ id: z.number() }))`
  SELECT id FROM users
  WHERE ${sql.and([
    name !== undefined && sql.fragment`name = ${name}`,
    email ? sql.fragment`email = ${email}` : null,
  ])}
`;
// Analyzed as: SELECT id FROM users WHERE (((name = $1) OR TRUE) AND ((email = $2) OR TRUE))
```

The members of `sql.and`, `sql.or`, `sql.list` and `sql.join` are read from an array written in place, or from a `const` array in the same file that is only passed to these helpers. With any other array, such as `ids.map(...)` or one that is pushed to, the query is skipped.

### Support Matrix

Legend: `✅` supported, `⚠️` partial support, `❌` unsupported.

| Library syntax | Support | Notes |
| -------------- | ------- | ----- |
| `sql.unsafe` | ✅ | Validated as a query, type annotations skipped |
| `sql.type(schema)` | ✅ | Validated as a query, Zod schema checked against DB result types; suggestions by default, autofix with `enforceType: "fix"` |
| `sql.prepared("name", schema)` | ✅ | Checked like `sql.type(schema)` |
| `createSqlTag({ typeAliases })` | ✅ | Queries on the tag are checked like queries on Slonik's own `sql` |
| `sql.typeAlias("name")` | ✅ | Validated as a query, Zod schema of the alias checked against DB result types, without a fix. Slonik's own `sql` has no alias schemas, so there only the query is checked |
| Embedded fragment variables like `${sql.fragment\`...\`}` | ✅ | Inlined into the outer query, with plain values typed as in the query itself |
| `${full ? sql.fragment\`...\` : sql.fragment\`\`}` | ✅ | Checked [in every version](#choosing-between-fragments) |
| A query inside a query | ✅ | Inlined into the outer query |
| Standalone `sql.fragment` | ⚠️ | Intentionally skipped because it is not a complete query on its own |
| `sql.identifier(["schema", "table"])` | ✅ | Inlined as escaped identifiers |
| `sql.json(...)`, `sql.jsonb(...)`, `sql.binary(...)`, `sql.date(...)`, `sql.timestamp(...)`, `sql.interval(...)`, `sql.uuid(...)` | ✅ | Rewritten to typed SQL placeholders |
| `sql.array([...], "type")` | ✅ | Rewritten as `type[]` |
| `sql.unnest([...], ["type1", "type2"])` | ✅ | Rewritten as `unnest(type1[], type2[])` |
| `sql.literalValue("foo")` | ✅ | Inlined as a SQL literal |
| `sql.and([...])`, `sql.or([...])` | ⚠️ | Built with every filter present; the query is skipped when the array can't be read |
| `sql.list([...])`, `sql.join([...], glue)` | ⚠️ | Members are joined; the query is skipped when the array can't be read |

## Manual Configuration

If you prefer not to use the plugin, you can configure SafeQL manually:

::: tabs key:eslintrc

== Flat Config

```js
// eslint.config.js

import safeql from "@ts-safeql/eslint-plugin/config";
import { defineConfig } from "eslint/config";

export default defineConfig(
  // ...
  safeql.configs.connections({
    // ... (read more about configuration in the API docs)
    targets: [
      {
        tag: "sql.+(type\\(*\\)|typeAlias\\(*\\)|unsafe)",
        skipTypeAnnotations: true,
      },
    ],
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
  // ...
  "rules": {
    // ...
    "@ts-safeql/check-sql": [
      "error",
      {
        "connections": [
          {
            // ... (read more about configuration in the API docs)
            "targets": [
              {
                "tag": "sql.+(type\\(*\\)|unsafe)",
                "skipTypeAnnotations": true
              }
            ]
          }
        ]
      }
    ]
  }
}
```

:::

::: warning Manual Configuration Limitations
The manual approach doesn't support Zod schema validation, helper translation, or fragment inlining. For full Slonik support, use the plugin.
:::
