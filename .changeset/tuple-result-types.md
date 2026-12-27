---
"@ts-safeql/eslint-plugin": patch
---

A `transform` that returns a tuple, such as `[{type}[], number]`, now accepts every way to write the same type. Before, a correct type was reported when its fields were in another order or its parts had names.

```ts
sql<[rows: { name: string; id: number }[], count: number]>`SELECT id, name FROM users`;
```
