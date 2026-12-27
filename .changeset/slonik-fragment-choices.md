---
"@ts-safeql/eslint-plugin": minor
"@ts-safeql/plugin-slonik": minor
"@ts-safeql/plugin-utils": minor
---

Slonik queries that choose between fragments are now checked in every version. Before, they were skipped.

```ts
const User = z.object({ id: z.number(), name: z.string().optional() });

sql.type(User)`SELECT id ${full ? sql.fragment`, name` : sql.fragment``} FROM users`;
```

The Zod schema has to accept the row of each version, with an optional field or a `z.union`.

Plugins can return `parts` from `onExpression` for an expression that joins others with SQL, such as `sql.join`.
