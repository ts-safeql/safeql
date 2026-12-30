---
"@ts-safeql/plugin-typeorm": patch
---

Check a condition function that you add to a TypeORM query from elsewhere, such as in a filter that gets the query as a parameter.

```ts
const isOlder = (age: number) => (qb: SelectQueryBuilder<Member>) => {
  qb.setParameters({ age });
  return `${qb.alias}.agee > :age`;
};

function filterByAge(query: SelectQueryBuilder<Member>) {
  // 🔴 Before: nothing is reported
  // 🟢 After: column entity.agee does not exist
  query.andWhere(isOlder(18));
}
```
