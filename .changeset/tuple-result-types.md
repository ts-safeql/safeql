---
"@ts-safeql/eslint-plugin": patch
---

A `transform` that returns a tuple, such as `[{type}[], number]`, now accepts a type whose fields are in another order or whose parts have names. Before, such a correct type was reported.

```ts
sql<[rows: { name: string; id: number }[], count: number]>`SELECT id, name FROM users`;
```
