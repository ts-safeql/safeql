---
"@ts-safeql/plugin-utils": major
---

Plugin API v2. Plugins ask type questions through `context.types` instead of the TypeScript checker, so they keep working with TypeScript 7. Plugins that still need the checker can use `context.unstable_typescript`. See [Plugin authors](https://safeql.dev/guide/migrating-to-v6#plugin-authors).

- `ExpressionContext.tsTypeText` is now `typeText`, and `resolveQuery` gets the query `node` instead of `tsNode`, `tsType` and `tsTypeText`.
- `isImportedFrom` takes one object: `{ node, moduleName, exportName }`.
- The TypeScript helpers in `ast` moved to `ast.TypeScriptSymbolResolver`, built from a type checker.
- `QuerySourceMapEntry` no longer has `offset`.
- `onExpression` can return `{ sql, values }`, and `connectionDefaults` can be a function of the linted project.
