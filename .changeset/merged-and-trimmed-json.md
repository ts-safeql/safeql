---
"@ts-safeql/eslint-plugin": minor
---

Merging JSON with `||`, or removing keys with `-` and `#-`, no longer turns its type into `any`. This works for JSON that SafeQL already knows the shape of: JSON built in the query or in a view, whole rows, and columns with a JSON Schema check.

```ts
// before: { member: any }
// after:  { member: { id: number; name: string; team: string } }
sql`SELECT to_jsonb(m) - 'team_id' || jsonb_build_object('team', t.name) AS member
    FROM member m JOIN team t ON t.id = m.team_id`;
```

An annotation of such a query is now checked against the real shape, so a wrong one is reported. A plain `jsonb` column is still `any`.
