---
"@ts-safeql/eslint-plugin": minor
---

A column you join on with `USING` or `NATURAL JOIN` is no longer typed `| null`, just like a join written with `ON`.

```ts
// before: { team_id: number | null }
// after:  { team_id: number }
sql`SELECT team_id FROM member JOIN request USING (team_id)`;
```

`LEFT`, `RIGHT` and `FULL` joins are unchanged.
