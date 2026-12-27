---
"@ts-safeql/eslint-plugin": patch
---

`SELECT *` with `unnest()` of a `tsvector` no longer hides a `null` that PostgreSQL returns. The words of a `tsvector` can have no positions, and the columns after them were typed with their neighbour's `null`.

```ts
// before: { lexeme: string; positions: number[]; weights: string[] | null }
// after:  { lexeme: string; positions: number[] | null; weights: string[] | null }
sql`SELECT * FROM unnest('cat sat'::tsvector)`;
```
