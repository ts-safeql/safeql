---
"@ts-safeql/plugin-typeorm": patch
---

Check query builders on an `EntitySchema`. SafeQL skipped them before.

```ts
const members = dataSource.getRepository(MemberSchema);

// 🔴 Before: nothing is reported
// 🟢 After: column m.agee does not exist
members.createQueryBuilder("m").where("m.agee > 18").getMany();
```
