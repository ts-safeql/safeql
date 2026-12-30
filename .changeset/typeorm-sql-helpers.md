---
"@ts-safeql/plugin-typeorm": patch
---

Check TypeORM conditions that get their SQL from a helper function. SafeQL skipped the whole query before.

```ts
const isAdult = (alias: string) => `${alias}.agee > 18`;

// 🔴 Before: nothing is reported
// 🟢 After: column m.agee does not exist
members.createQueryBuilder("m").where(isAdult("m")).getMany();
```
