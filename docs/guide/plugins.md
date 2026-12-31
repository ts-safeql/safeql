---
layout: doc
---

# Plugin API

::: warning EXPERIMENTAL
The plugin API is experimental and may change in future releases.
:::

Plugins let library authors and teams adapt SafeQL to the SQL libraries and conventions they already use. With a plugin, you can provide a custom database connection, teach SafeQL which tagged templates should be treated as SQL, and control how interpolated expressions are analyzed.

## Conventions

- Name packages `safeql-plugin-<name>` or scope under your org (e.g., `@myorg/safeql-plugin-foo`).
- Include `safeql-plugin` in `package.json` keywords.
- Default-export the `definePlugin()` result.

## Using Plugins

Install the plugin alongside `@ts-safeql/eslint-plugin`, then add it to your connection config:

```js
import safeql from "@ts-safeql/eslint-plugin/config";
import myPlugin from "safeql-plugin-example";

export default [
  safeql.configs.connections({
    plugins: [myPlugin({/* options */})],
    targets: [{ tag: "sql" }],
  }),
];
```

## Authoring a Plugin

Use `definePlugin` from `@ts-safeql/plugin-utils`:

```ts
import { definePlugin } from "@ts-safeql/plugin-utils";

export default definePlugin({
  name: "my-plugin",
  package: "safeql-plugin-my-plugin",
  setup(config) {
    return {
      // hooks go here
    };
  },
});
```

### Simple Examples

**Custom connection:**

```ts
export default definePlugin<{ connectionString: string }>({
  name: "my-db",
  package: "safeql-plugin-my-db",
  setup(config) {
    return {
      createConnection: {
        cacheKey: config.connectionString,
        handler: () => postgres(config.connectionString),
      },
    };
  },
});
```

**Type overrides for a SQL library:**

```ts
export default definePlugin({
  name: "my-library",
  package: "safeql-plugin-my-library",
  setup() {
    return {
      connectionDefaults: {
        overrides: {
          types: { json: "JsonToken", date: "DateToken" },
        },
      },
    };
  },
});
```

### Options

| Option    | Description                                                 |
| --------- | ----------------------------------------------------------- |
| `name`    | Short identifier. Used in error messages.                   |
| `package` | npm package name. Used to resolve the plugin in the worker. |
| `setup`   | Factory function. Receives user config, returns hooks.      |

## Hooks

### `createConnection`

- **Type:** `{ cacheKey: string; handler(): Promise<Sql> }`

Provides a custom database connection.

- `cacheKey` — stable string for connection deduplication. Same key reuses the existing connection.
- `handler` — returns a [postgres](https://github.com/porsager/postgres) `Sql` instance.

When `databaseUrl` or `migrationsDir` is specified, `createConnection` is ignored. If multiple plugins provide this hook, the last one wins.

### `createShadowDatabase`

- **Type:** `(context: { projectDir: string }) => Promise<Sql>`

Provides an empty database for [`migrationsDir`](/api/#connections-migrationsdir), so SafeQL doesn't create a shadow database on a PostgreSQL server. SafeQL applies the migrations to it, checks the queries against it, and ends the connection when it is done.

It returns a [postgres](https://github.com/porsager/postgres) `Sql` instance with one connection (`max: 1`). Never return a connection to a database that holds data.

A plugin that runs its own migrations, such as `@ts-safeql/plugin-kysely`, runs them on this database through `sql`. The database has no URL, so reading `databaseUrl` in a `migrate` hook throws. If multiple plugins provide this hook, the last one wins.

### `migrate`

- **Type:** `(context: { sql; databaseUrl; migrationsDir; projectDir }) => Promise<void | false>`

Applies the migrations in [`migrationsDir`](/api/#connections-migrationsdir) to SafeQL's empty database, in place of the built-in `.sql` runner. Return `false` to have the built-in runner apply them, for example when the folder holds none of the library's own migrations.

### `connectionDefaults`

- **Type:** `Record<string, unknown> | ((project: PluginProjectFacts) => Record<string, unknown>)`

Default values deep-merged into the connection config. User values take priority. When multiple plugins provide defaults, all are merged.

```ts
connectionDefaults: {
  overrides: {
    types: { json: "MyJsonType" },
  },
},
```

Return them from a function when they depend on the linted project. `project.listImportedNames(moduleName)` returns the names the project's files import from a module:

```ts
connectionDefaults: (project) => {
  const usesPg = project.listImportedNames("kysely").includes("PostgresDialect");
  return usesPg ? { overrides: { types: { point: "{ x: number; y: number }" } } } : {};
},
```

### `onTarget`

- **Type:** `(params: { node; context }) => TargetMatch | false | undefined`
- **Kind:** `sync`

Called for each `TaggedTemplateExpression`. Determines whether the tag is a SQL query.

**Return values:**

- `TargetMatch` — proceed with checking (optionally with custom behavior)
- `false` — skip this tag entirely
- `undefined` — defer to next plugin or SafeQL default

```ts
interface TargetMatch {
  skipTypeAnnotations?: boolean;
  /** Turns the row type into the type the tag returns, such as "{type}[]". Replaces the target's `transform`. */
  transform?: ResultTransform;
  /** Set it when the driver sends each value without its type, as `pg` does. */
  sendsUntypedValues?: boolean;
  /** Returns the row type with its fields named as the library returns them. Replaces the target's `fieldTransform`. */
  renameFields?: (row: PluginResolvedTarget) => PluginResolvedTarget;
  typeCheck?: (ctx: TypeCheckContext) => TypeCheckReport | undefined;
}
```

**Example:** Skip `sql.fragment`, allow `sql.unsafe` without type checking:

```ts
onTarget({ node, context }) {
  const tag = node.tag;
  if (tag.type === "MemberExpression" && tag.property.name === "fragment") {
    return false;
  }
  if (tag.type === "MemberExpression" && tag.property.name === "unsafe") {
    return { skipTypeAnnotations: true };
  }
  return undefined;
}
```

### `onExpression`

- **Type:** `(params: { node; context }) => string | ExpressionSql | false | undefined`
- **Kind:** `sync`

Called for each interpolated expression inside a matched template.

**Return values:**

- `string` — inline SQL fragment (`$N` as placeholder, e.g., `"$N::jsonb"`)
- `{ sql, values }` — the same, with the expression sent for each `$N`, so SafeQL knows which values can be null. List a value in `plainValues` too when SafeQL should type it like a plain `${value}` in the query. Set `canReplaceValues: true` when the library can send something else than a value's type says, such as SQL or a replacement for `undefined`. When the expression is a nested template, such as a fragment, return it as `template` too: SafeQL then reads the template itself and calls `onExpression` for each expression in it. When it joins other expressions with SQL, return them in order as `parts`, such as `[a, " AND ", b]`
- `false` — skip the entire query (too dynamic to analyze)
- `undefined` — use SafeQL default behavior

Set `checksChoices: true` on the plugin when an expression can [choose between fragments](/compatibility/postgres.js#choosing-between-fragments). Return `undefined` or `false` for the choice itself, and SafeQL calls `onExpression` for each side of `? :`, `&&`, `||` and `??`, and checks every version of the query.

```ts
interface ExpressionSql {
  sql: string;
  values: readonly TSESTree.Expression[];
  plainValues?: readonly TSESTree.Expression[];
  canReplaceValues?: boolean;
  template?: TSESTree.TemplateLiteral;
  parts?: SqlParts;
}

type SqlParts = readonly (string | TSESTree.Expression | OptionalSqlParts)[];

interface OptionalSqlParts {
  condition: TSESTree.Expression;
  whenTrue: SqlParts;
  whenFalse: SqlParts;
  whenUnknown: SqlParts;
}

interface ExpressionContext {
  precedingSQL: string;
  types: PluginTypeFacts;
  typeText: string;
  unstable_typescript: {
    checker: ts.TypeChecker;
    tsNode: ts.Node;
    findExpression?(tsNode: ts.Node): TSESTree.Expression | null;
  } | null;
}

interface PluginTypeFacts {
  getTypeText(node: TSESTree.Node): string;
  getApparentTypeText(node: TSESTree.Node): string;
  listPropertyNames(node: TSESTree.Node): readonly string[];
  listBaseTypeNames(node: TSESTree.Node): readonly string[];
  getArrayElementTypeText(node: TSESTree.Node): string | null;
  listTupleElementTypeTexts(node: TSESTree.Node): readonly string[] | null;
  describeRow?(node: TSESTree.Node): {
    isList: boolean;
    keys: readonly string[];
    canBeText: boolean;
  } | null;
  isImportedFrom(options: {
    node: TSESTree.Identifier;
    moduleName: string;
    exportName?: string;
  }): boolean;
  resolveInitializer(node: TSESTree.Identifier): TSESTree.Expression | null;
  listDeclarations(node: TSESTree.Identifier): readonly TSESTree.Node[];
  isReassignable(node: TSESTree.Identifier): boolean;
  listTypeNamesFrom(node: TSESTree.Node, moduleName: string): readonly string[];
  getStaticValue(node: TSESTree.Node): StaticValue | { unresolved: true };
}
```

Every hook that receives a node also receives `context.types`. Prefer it over `unstable_typescript`, which can change with any TypeScript release and is `null` where there is no checker. When it is `null`, return `undefined` from `onTarget` and `onExpression`, and `"skip"` from `resolveQuery`.

**Example:** Handle library-specific helpers:

```ts
onExpression({ node, context }) {
  if (isCallTo(node, "json")) return { sql: "$N::jsonb", values: [node.arguments[0]] };
  if (isCallTo(node, "identifier")) return buildIdentifier(node);
  if (isCallTo(node, "join")) return false; // too dynamic
  return undefined;
}
```

### `resolveQuery`

- **Type:** `(context: { node; types; project; … }) => ResolvedQuery | TextQuery | "skip"`
- **Kind:** `sync`

Called for each function call that `queryNodeKinds` picks. Returns the SQL the call runs, or `"skip"` when it runs none.

SafeQL compares the call's type argument with the row type. When the type argument is something else, set `skipTypeAnnotations: true`. The SQL is still checked:

```ts
resolveQuery({ node }) {
  return {
    kind: "sql",
    text: buildSql(node),
    sourcemaps: [],
    skipTypeAnnotations: true,
  };
}
```

SafeQL reports an error in the SQL at the call, or at its last method when it is a chain, such as `execute` in `db.selectFrom("person").execute()`. To report it at a part of the call, such as an argument, add an entry to `sourcemaps`. `generated` is where that part is in the SQL, and `original` is where it is in the code. The positions in `original` count from the start of the call.

To check the type yourself, return a `typeCheck` with `kind: "sql"`. SafeQL then calls it in place of its own check, with the row type as `output`.
