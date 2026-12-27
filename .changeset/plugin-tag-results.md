---
"@ts-safeql/eslint-plugin": minor
"@ts-safeql/plugin-utils": minor
---

A plugin can say what a `sql` tag returns, so its users don't have to set a target. Return a `transform` from `onTarget`:

```ts
onTarget: ({ node }) => (isMyTag(node.tag) ? { transform: "{type}[]" } : undefined);
```

With `sendsUntypedValues`, SafeQL checks the query as `pg` sends it, with values that have no type.
