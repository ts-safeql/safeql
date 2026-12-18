---
title: "SafeQL v6: A New Engine"
author:
  name: Eliya Cohen
date: 2026-12-15
sidebar: false
next: false
prev: false
comments: true
head:
  - - meta
    - property: og:type
      content: website
  - - meta
    - property: og:title
      content: "SafeQL v6: A New Engine"
  - - meta
    - property: og:image
      content: https://safeql.dev/safeql-og.jpg
  - - meta
    - property: og:url
      content: https://safeql.dev/blog/safeql-v6
  - - meta
    - property: og:description
      content: SafeQL v6 infers types with a new engine. What's new, what breaks, and how to upgrade.
  - - meta
    - name: twitter:card
      content: summary_large_image
---

# SafeQL v6: A New Engine

_December 15, 2026_

::: tip TL;DR
SafeQL v6 has a rebuilt inference engine. Your SafeQL rule options stay the same, and `eslint --fix` handles most of the upgrade.

**Upgrading from v5?** Follow [Migrate from v5 to v6](/guide/migrating-to-v6). It includes a prompt for your AI agent.
:::

SafeQL v6 is out. You use SafeQL the same way, with better types and fewer bugs. It's a smaller release than the number suggests.

Quick links: [Migrate from v5 to v6](/guide/migrating-to-v6) · [Changelog](https://github.com/ts-safeql/safeql/releases) · [GitHub](https://github.com/ts-safeql/safeql)

## A Rebuilt Engine

v6 has a new engine, written from scratch. v5 inferred types from the query and used PostgreSQL's types as a fallback. v6 starts from PostgreSQL's types and adds what PostgreSQL leaves out, like whether a value can be null.

v5 got the type right for most queries, and those inferred types stay the same. v6 is more precise in the less common ones, such as aggregates, JSON and outer joins.

What you get from it:

- **More accurate types.**
- **Too many bug fixes to count.**
- **PostgreSQL 18 and 19 support.**
- **Schema changes apply on the next lint run** when SafeQL connects with `databaseUrl`.
- **Clearer errors** for a refused connection, a failed migration file and a plugin that couldn't connect.
- **No prepared statements left on your connection** after a check.

## Upgrading

v6 is a major version because of these changes:

- **Node.js 22.12 or later, ES modules only.** `eslint.config.cjs` keeps working.
- **Some inferred types changed**, so an existing annotation can fail the lint until you run `--fix`.
- **Some queries are now reported as errors**, because PostgreSQL rejects them when they run. The usual one is `WHERE ${name} IS NULL`, where PostgreSQL can't tell the type. Write `${name}::text IS NULL`.
- **Plugin API v2.** Plugins have to move to it. See [Plugin API v2](#plugin-api-v2) below.
- **One version number** for all `@ts-safeql` packages, starting at 6.0.0.
- **`libpg-query` is no longer needed.** SafeQL now has its own SQL parser, built from PostgreSQL's grammar.
- **A column alias named `ignore` or `respect` needs `AS`**, because SafeQL reads SQL the way PostgreSQL 19 does. Write `SELECT 1 AS ignore`, not `SELECT 1 ignore`.

Your rule options stay the same. [Migrate from v5 to v6](/guide/migrating-to-v6) has the full steps, the errors you may see and how to fix them, and a prompt to give to an AI agent. In short:

1. Remove `libpg-query` from your own dependencies.
2. Upgrade every `@ts-safeql` package you use, plugins included, to the same version.
3. Run `eslint --fix` and review the changed annotations, especially those that gained `| null`.

```sh
npm uninstall libpg-query
npm install -D @ts-safeql/eslint-plugin@6
```

On one production codebase of about 7,900 files, 68 annotations had to change, and linting took about as long as in v5.

With `enforceType: "suggest"`, `--fix` leaves annotations alone and you apply each suggestion yourself.

## Plugin API v2

If you only use SafeQL's own plugins, upgrade them with the rest and you're done. This part is for plugin authors.

In v5, every hook received the TypeScript checker. In v6, hooks ask type questions through `context.types`, which takes the same syntax-tree nodes your hooks already receive. TypeScript 7 replaces the checker's API, and `context.types` stays the same across versions.

```ts
// v5
interface ExpressionContext {
  precedingSQL: string;
  checker: ts.TypeChecker;
  tsNode: ts.Node;
  tsType: ts.Type;
  tsTypeText: string;
}

// v6
interface ExpressionContext {
  precedingSQL: string;
  types: PluginTypeFacts;
  typeText: string;
  unstable_typescript: { checker: ts.TypeChecker; tsNode: ts.Node } | null;
}
```

`context.types` answers the common questions, such as `getTypeText(node)`, `isImportedFrom({ node, moduleName })`, `resolveInitializer(identifier)` and `getStaticValue(node)`.

What else changed:

- `tsTypeText` is now `typeText`.
- `resolveQuery` receives the query's `node` in place of `tsNode`, `tsType` and `tsTypeText`.
- If you still need the checker, read `context.unstable_typescript`. It can change with any TypeScript release, and it is `null` where there is no checker.

Hook names, `definePlugin`, `PluginResolvedTarget` and `PluginTestDriver` are unchanged. [The Plugin API](/guide/plugins) lists everything.

## Feedback

If v6 infers a type you didn't expect, please [open an issue](https://github.com/ts-safeql/safeql/issues) with the query, the table definitions and the type you expected.
