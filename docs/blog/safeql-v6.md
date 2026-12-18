---
title: "SafeQL v6: A New Engine"
author:
  name: Eliya Cohen
date: 2026-12-15
sidebar: false
next: false
prev: false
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

<img src="/safeql-v6-hero.webp" width="1280" height="640" alt="SafeQL v6: A New Engine, next to the SafeQL shield with the PostgreSQL elephant">

::: tip TL;DR
SafeQL v6 has a rebuilt inference engine. `eslint --fix` can update changed type annotations.

**Upgrading from v5?** Follow [Migrate from v5 to v6](/guide/migrating-to-v6).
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
- **No prepared statements left on your connection** after a check.

## Upgrading

SafeQL v6 is a major release with breaking changes to Node.js support, inferred types, and the plugin API. Option names stay the same, but some [glob patterns](/guide/migrating-to-v6#glob-patterns) match differently.

For the full upgrade steps and changes, see [Migrate from v5 to v6](/guide/migrating-to-v6).

## Plugin API v2

If you only use SafeQL's own plugins, upgrade them with the rest and you're done. This part is for plugin authors.

In v5, some hooks received the TypeScript checker. In v6, hooks ask type questions through `context.types`, which takes the same syntax-tree nodes your hooks already receive. TypeScript 7 replaces the checker's API, and `context.types` stays the same across versions.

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

---

### A small note

AI agents have come a long way in the past year. After much thought, I'm moving SafeQL to a fully agent-driven workflow for development and reviews. I want to take SafeQL further, and I'm excited about what this makes possible. Quality remains a priority, and I'm responsible for what gets merged. Our [AI policy](https://github.com/ts-safeql/safeql/blob/main/CONTRIBUTING.md#using-ai) is in the contributing guide.
