---
"@ts-safeql/plugin-utils": major
---

Plugin API v2: plugin hooks no longer receive the TypeScript checker or parser services. They ask type questions through `context.types` (`PluginTypeFacts`), which works on ESLint nodes, so plugins don't depend on the checker API that TypeScript 7 replaces.

- `ExpressionContext.tsTypeText` is now `typeText`.
- `resolveQuery` receives the query `node` in place of `tsNode`, `tsType` and `tsTypeText`. Call `context.types.getTypeText(node)` for the type text.
- `PluginTypeFacts.isImportedFrom` takes one options object: `isImportedFrom({ node, moduleName, exportName })`.
- The TypeScript helpers in the `ast` export are methods of `ast.TypeScriptSymbolResolver`, built from a type checker. `getMethodName`, `getStringLiterals`, `getMemberNames`, `getRootIdentifier`, `getBindingInitializer`, `getPropertyName` and `getSymbolCandidates` are removed from `ast`. `ast.estree` is unchanged.
- `QuerySourceMapEntry` no longer has an `offset`.
- `onExpression` can return `{ sql, values }`, where `values` holds the expression sent for each `$N`. SafeQL reads from them which values can be null.
- `connectionDefaults` can be a function of the linted project. Its `project.listImportedNames(moduleName)` lists the names the project imports from a module, so defaults can depend on the libraries the project uses.

Plugins that still need the checker can read `context.unstable_typescript`, which holds `{ checker, tsNode }`, or `null` where there is no checker. It can change with any TypeScript release. See the [migration guide](https://safeql.dev/guide/migrating-to-v6#plugin-authors).
