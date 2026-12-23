---
"@ts-safeql/eslint-plugin": patch
---

Strict comparisons using `citext` are no longer typed as nullable when their operands are non-null. Inner joins on nullable `citext` keys also infer the matched keys as non-null.

```ts
// before: { match: boolean | null }
// after:  { match: boolean }
sql`SELECT name = 'x' AS match FROM account`;
```
