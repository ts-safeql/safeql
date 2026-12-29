---
"@ts-safeql/plugin-typeorm": minor
---

New plugin: check TypeORM queries. It covers `query()`, the `sql` tag and query builder chains, and can build the database from your migration classes. See [the docs](https://safeql.dev/compatibility/typeorm.html).

```ts
// typeorm({ dataSource: "src/data-source.ts" })
// 🔴 Before: not checked
// 🟢 After:  column m.age does not exist
members.createQueryBuilder("m").where("m.age > 18").getMany();
```
