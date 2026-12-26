# Authoring a SafeQL Plugin

## Checklist

- [ ] Create a new package under `packages/plugins/<name>/` (see [creating a package](creating-package.md))
- [ ] Add `@ts-safeql/plugin-utils` as a dependency
- [ ] Add `postgres` as a dependency (if using `createConnection`)
- [ ] Add `@typescript-eslint/utils` as a devDependency if you import `TSESTree`/`ParserServices` types
- [ ] Default-export a `definePlugin()` result
- [ ] Add tests under `test/plugin.spec.ts`
- [ ] Add a demo under `demos/plugin-<name>/`
- [ ] Add a docs page at `docs/plugins/<name>.md` or update `docs/compatibility/<name>.md`
- [ ] Add sidebar entry in `docs/.vitepress/config.ts`

## Plugin Hooks

### `createConnection`

Custom database connection strategy. Returns a `postgres` Sql instance.

### `buildDatabase`

Fills the lint database of a connection that has no `databaseUrl` or `migrationsDir`. `handler` returns what it was built from as plain JSON data, which SafeQL stores with the database for the next ESLint process. `listFiles` turns it into the files to watch, and must list everything the database depends on. Set `version` to the package's version, or every process builds the database again. Add `hasEntity` for `chooseConnection`, and `readSources` so that it works with a `databaseUrl` too.

### `chooseConnection({ node, context, connections })`

Chooses the one connection a query belongs to, when several use the plugin. Passed to `definePlugin` next to `setup`, not returned from it. Return `{ connection, note }`, or `undefined` to let every connection decide for itself.

### `connectionDefaults`

Default config values merged under user config. Use for library-specific type overrides. Use a function when they depend on the linted project: it receives `project.listImportedNames(moduleName)`.

### `onTarget({ node, context })`

Called for each TaggedTemplateExpression. Return:

- `TargetMatch` object to proceed with checking
- `false` to skip entirely (e.g., `sql.fragment`)
- `undefined` to defer to SafeQL default

A tag gets the options of the target that names it. A tag no target names, such as postgres.js's `tx`, gets the `transform` and `fieldTransform` of the first tag target, unless your plugin sets a `transform` in the match.

### `onWrapper({ node, context })`

Called for a call that a `wrapper` target names. Return how the library turns the row type into its result, such as `"{type}[]"`, or `undefined` to defer. The target's own `transform` wins.

### `onExpression({ node, context })`

Called for each interpolated expression. Return:

- `string` - SQL fragment (use `$N` for placeholder)
- `{ sql, values }` - the same, with the expression sent for each `$N`, so SafeQL knows which can be null. List those that node-postgres sends itself in `driverValues`, and SafeQL gives them a type
- `false` - skip the entire query
- `undefined` - use default `$N::type` behavior

## Key Constraints

- Use `type` aliases (not `interface`) for the config type
- Plugin names are auto-prefixed with `safeql-plugin-`
- Package names must be prefixed with `plugin-` (e.g., `@ts-safeql/plugin-auth-aws`)

## Example Structure

```
packages/plugins/my-lib/
├── src/
│   └── index.ts              # definePlugin() export
├── test/
│   └── plugin.spec.ts        # PluginTestDriver and RuleTester tests
├── package.json
├── tsconfig.json
└── build.config.ts
```

## Testing

Test the SQL a plugin builds with `PluginTestDriver` from `@ts-safeql/plugin-utils/testing`:

```ts
import { PluginTestDriver } from "@ts-safeql/plugin-utils/testing";
import plugin from "./plugin";

const driver = new PluginTestDriver({ plugin: plugin.factory({}) });
const result = driver.toSQL(`import { sql } from "my-lib"; sql.unsafe\`SELECT 1\``);
expect(result).toEqual({ sql: "SELECT 1" });
```

Test the rule end to end with `@typescript-eslint/rule-tester` and a real database.
