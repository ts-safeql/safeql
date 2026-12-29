---
"@ts-safeql/plugin-slonik": minor
---

Check tags made with `createSqlTag()`, and schemas written with `zod/mini`. If your tag has its own `typeParsers`, describe them in `overrides.types`.

```ts
const sql = createSqlTag({ typeAliases: { id: z.object({ id: z.number() }) } });

// 🔴 Before: not checked
// 🟢 After:  Zod schema does not match query result
sql.typeAlias("id")`SELECT name FROM customer`;
```
