---
"@ts-safeql/eslint-plugin": patch
---

Taking the nulls out of an array with `array_remove(xs, NULL)` now gives an array without `null`, so you don't have to filter it again in your code.

```ts
// before: { teams: (number | null)[] }
// after:  { teams: number[] }
sql`SELECT array_remove(array_agg(team_id), NULL) AS teams FROM member GROUP BY name`;
```
