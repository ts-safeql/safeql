---
"@ts-safeql/plugin-typeorm": patch
---

Check more TypeORM queries that get their SQL from a helper: one whose default value uses another argument, and one that uses its arguments in a subquery.

```ts
const isAdult = (alias: string, column = `${alias}.agee`) => `${column} > 18`;

// 🔴 Before: nothing is reported
// 🟢 After: column m.agee does not exist
members.createQueryBuilder("m").where(isAdult("m")).getMany();
```
