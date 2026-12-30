---
"@ts-safeql/plugin-typeorm": patch
---

An error in a condition of a TypeORM query builder is now underlined at that condition, instead of at the whole query:

```ts
dataSource
  .getRepository(Member)
  .createQueryBuilder("member")
  .where("member.name = :name", { name })
  // 🔴 Before: every line of the query is underlined
  // 🟢 After: only "member.role = 'admin'" is
  .andWhere("member.role = 'admin'")
  .getMany();
// Invalid Query: invalid input value for enum role: "admin"
```

This covers `where`, `having` and the conditions of joins. If you turned such an error off with an `eslint-disable-next-line` comment, move the comment to the line above the condition.
