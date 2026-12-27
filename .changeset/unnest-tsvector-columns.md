---
"@ts-safeql/eslint-plugin": patch
---

`SELECT u.*` from `unnest()` of a `tsvector` no longer hides a `null` when the query also reads a table. A word in a `tsvector` can have no positions, and the type now says so.

```ts
// before: { lexeme: string; positions: number[]; weights: string[] | null; id: number }
// after:  { lexeme: string; positions: number[] | null; weights: string[] | null; id: number }
sql`SELECT u.*, n.id FROM note n, unnest(n.search) u`;
```
