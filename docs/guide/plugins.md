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

[`chooseConnection`](#chooseconnection) is optional and goes next to `setup`, because it compares connections.

## Hooks

### `createConnection`

- **Type:** `{ cacheKey: string; handler(): Promise<Sql> }`

Provides a custom database connection.

- `cacheKey` — stable string for connection deduplication. Same key reuses the existing connection.
- `handler` — returns a [postgres](https://github.com/porsager/postgres) `Sql` instance.

When `databaseUrl` or `migrationsDir` is specified, `createConnection` is ignored. If multiple plugins provide this hook, the last one wins.

### `buildDatabase`

- **Type:** `DatabaseBuilder<Sources>`

Fills the lint database of a connection that has no `databaseUrl` or `migrationsDir`, from files the plugin finds itself.

- `cacheKey` — names what the database is built from. Connections with the same key share a database.
- `handler` — fills the empty database, and returns what it was built from. When it throws, add the same data to the error as `sources`. SafeQL then waits for one of the files to change, for up to a minute, before it builds again. Without `sources`, every linted file repeats a build that fails.
- `listFiles` — returns every file the database depends on, with the ones added since. SafeQL builds the database again when one of them changes, or when the list does.
- `version` — changes when the plugin can build something else from the same files. The version of your package is enough. Without it, every ESLint process builds the database again.
- `hasEntity` — returns whether the project maps a class to a table of the database, for [`chooseConnection`](#chooseconnection).
- `readSources` — returns the same as `handler` without building anything. `chooseConnection` uses it for a connection that has a `databaseUrl`.

SafeQL keeps the database, and stores the sources with it as JSON. The next ESLint process passes them to `listFiles` and `hasEntity` without calling `handler`, so return plain data:

```ts
type Sources = { files: string[]; globs: string[] };

const buildDatabase: DatabaseBuilder<Sources> = {
  version: packageJson.version,
  cacheKey: (projectDir) => JSON.stringify([projectDir, config.globs]),
  async handler({ sql, projectDir }) {
    const globs = config.globs.map((glob) => path.join(projectDir, glob));
    const files = globSync(globs).sort();
    for (const file of files) {
      await sql.unsafe(readFileSync(file, "utf8"));
    }
    return { files, globs };
  },
  listFiles: ({ files, globs }) => [...files, ...globSync(globs)],
};
```

SafeQL creates the database on the connection's [`connectionUrl`](/api/#connections-connectionurl-optional). A plugin's `createConnection` takes precedence. If multiple plugins provide this hook, the last one wins.

### `chooseConnection`

- **Type:** `(params: { node; context; connections }) => { connection; note: string } | undefined`
- **Kind:** `sync`

Chooses the one connection a query belongs to, when several connections use the plugin:

```ts
export default definePlugin({
  name: "my-plugin",
  package: "my-safeql-plugin",
  setup: (config: { variable: string }) => ({}),
  chooseConnection({ node, context, connections }) {
    const variable = readVariableName(node, context);
    const connection = connections.find(({ config }) => config.variable === variable);
    return connection && { connection, note: `Checked against the database of ${variable}.` };
  },
});
```

- `connections` — the connections that use the plugin and can check the query, in the user's order. Each has the plugin's `config`, and `hasEntity({ name, file })`, which asks the `hasEntity` of [`buildDatabase`](#builddatabase). It builds the databases that no query has needed yet, so call it only when nothing cheaper decides. A database that can't be built counts as `false` when another one has the entity, and is reported when none has.
- `note` — added when the SQL has an error, to say which database was used.

Connections without the plugin still check the query. Return `undefined` to let every connection decide for itself. If multiple plugins provide this hook, the first one is used.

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
  /** Turns the row type into the type the tag returns. Replaces the target's `transform`. */
  transform?: ResultTransform;
  /** Returns the row type with its fields named as the library returns them. Replaces the target's `fieldTransform`. */
  renameFields?: (row: PluginResolvedTarget) => PluginResolvedTarget;
  typeCheck?: (ctx: TypeCheckContext) => TypeCheckReport | undefined;
}
```

A `transform` is a string such as `"{type}[]"`, or a function that picks one from the kind of statement: `"select"`, `"insert"`, `"update"`, `"delete"`, `"merge"` or `"command"`.

A tag gets the options of the target that names it. A tag no target names gets the `transform` and `fieldTransform` of the first tag target, unless the match has a `transform`.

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

### `onWrapper`

- **Type:** `(params: { node; context }) => ResultTransform | undefined`
- **Kind:** `sync`

Called for a call that a `wrapper` target names. Returns how the library turns the row type into its result, such as `"{type}[]"`, or `undefined` to defer. The target's own `transform` wins.

### `resolveQuery`

- **Type:** `(context: ResolveQueryContext) => ResolvedQuery | "skip"`
- **Kind:** `sync`

Called for each call that `queryNodeKinds` selects, such as `[{ kind: "CallExpression", callee: { property: { nameIn: ["query"] } } }]`. Returns the SQL the call runs. The first connection whose plugin resolves the call checks it.

List the expressions sent as `$1`, `$2`, … in `values`, and SafeQL types them the way `node-postgres` sends them: `undefined` is `NULL`, and an object SafeQL has no type for is `jsonb`, or `bytea` when it holds bytes. SafeQL reports a query whose highest `$N` doesn't match their count. With an empty list, it skips a text that holds several statements.

### `onExpression`

- **Type:** `(params: { node; context }) => string | ExpressionSql | false | undefined`
- **Kind:** `sync`

Called for each interpolated expression inside a matched template.

**Return values:**

- `string` — inline SQL fragment (`$N` as placeholder, e.g., `"$N::jsonb"`)
- `{ sql, values }` — the same, with the expression sent for each `$N`, so SafeQL knows which values can be null. List a value in `plainValues` too when SafeQL should type it like a plain `${value}` in the query. List it in `driverValues` instead when `node-postgres` sends it itself, as for the `values` of [`resolveQuery`](#resolvequery). Set `canReplaceValues: true` when the library can send something else than a value's type says, such as SQL or a replacement for `undefined`. When the expression is a nested template, such as a fragment, return it as `template` too: SafeQL then reads the template itself and calls `onExpression` for each expression in it. When it joins other expressions with SQL, return them in order as `parts`, such as `[a, " AND ", b]`
- `false` — skip the entire query (too dynamic to analyze)
- `undefined` — use SafeQL default behavior

Set `checksChoices: true` on the plugin when an expression can [choose between fragments](/compatibility/postgres.js#choosing-between-fragments). Return `undefined` or `false` for the choice itself, and SafeQL calls `onExpression` for each side of `? :`, `&&`, `||` and `??`, and checks every version of the query.

```ts
interface ExpressionSql {
  sql: string;
  values: readonly TSESTree.Expression[];
  plainValues?: readonly TSESTree.Expression[];
  driverValues?: readonly TSESTree.Expression[];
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
    findExpression?(tsNode: ts.Expression): TSESTree.Expression | null;
  } | null;
}

interface PluginTypeFacts {
  getTypeText(node: TSESTree.Node): string;
  getApparentTypeText(node: TSESTree.Node): string;
  listPropertyNames(node: TSESTree.Node): readonly string[];
  listBaseTypeNames(node: TSESTree.Node): readonly string[];
  getArrayElementTypeText(node: TSESTree.Node): string | null;
  listTupleElementTypeTexts(node: TSESTree.Node): readonly string[] | null;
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
