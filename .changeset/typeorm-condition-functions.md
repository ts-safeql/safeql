---
"@ts-safeql/plugin-typeorm": patch
---

Check TypeORM conditions that are written as a function, so you can share them between queries. SafeQL skipped the whole query before.

```ts
const isOlder = (age: number) => (qb: SelectQueryBuilder<Member>) => {
  qb.setParameters({ age });
  return `${qb.alias}.agee > :age`;
};

// 🔴 Before: nothing is reported
// 🟢 After: column m.agee does not exist
members.createQueryBuilder("m").where(isOlder(18)).getMany();
```
