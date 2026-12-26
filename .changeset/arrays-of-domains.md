---
"@ts-safeql/eslint-plugin": patch
---

An array of a domain now has the type the `postgres` driver returns, so code that passes lint no longer fails on real rows. The driver can't parse these arrays, so each element arrives as text.

```ts
// CREATE DOMAIN rating AS int
// before: { ratings: number[] }
// after:  { ratings: string[] }
sql`SELECT ratings FROM member`; // ["4", "5"]
```

To get numbers, cast the array to its base type: `ratings::int[]`. An override for the domain or its base type still applies.
