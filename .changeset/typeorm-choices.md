---
"@ts-safeql/plugin-typeorm": patch
---

Check both sides of a `? :` in a TypeORM query. SafeQL skipped the whole query before.

```ts
// 🔴 Before: nothing is reported
// 🟢 After: column m.agee does not exist
members
  .createQueryBuilder("m")
  .where(isAdult ? "m.agee > 18" : "m.visits > 0")
  .getMany();
```
