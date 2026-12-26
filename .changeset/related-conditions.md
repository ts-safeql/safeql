---
"@ts-safeql/eslint-plugin": minor
"@ts-safeql/plugin-postgres-js": minor
---

Conditions that ask the same thing in different ways now switch a query's fragments together. In this query, `teams.name` is only selected when `teams` is joined, so no error is reported:

```ts
sql`
  SELECT users.id ${mode === "full" ? sql`, teams.name` : sql``}
  FROM users ${mode !== "full" ? sql`` : sql`JOIN teams ON teams.id = users.team_id`}
`;
```

SafeQL understands `===`, `==`, `!`, `&&`, `||`, `Boolean(...)` and checks for `null`. An error lists only the conditions it needs, such as ``(when `name` and `exact`)``.
