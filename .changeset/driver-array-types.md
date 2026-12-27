---
"@ts-safeql/eslint-plugin": patch
"@ts-safeql/plugin-kysely": patch
"@ts-safeql/plugin-slonik": patch
---

Arrays of enums in Kysely and Slonik projects, and `numeric[]` in Kysely projects, now have the type `node-postgres` returns, so code that passes lint no longer fails on real rows.

```ts
// moods is a mood[] column, which node-postgres returns as "{sad,happy}"
sql<{ moods: string }>`SELECT moods FROM review`;
```

- An array of an enum is a `string` with Slonik and with Kysely's `PostgresDialect`.
- `numeric[]` is `number[]` with Kysely's `PostgresDialect`.
- `citext[]`, `name[]`, `xml[]`, `daterange[]` and the other arrays `node-postgres` doesn't parse are `string` with Kysely's `PostgresDialect`. You can still pass a `string[]` where a query expects such an array.
- If you use `pg` directly, set the new `"enum[]": "string"` key in `overrides.types`.
- If you registered your own parser for an array of an enum, its queries are reported until you set that array's type in `overrides.types`, such as `"_mood": "Mood[]"`.
