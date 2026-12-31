---
"@ts-safeql/plugin-typeorm": patch
"@ts-safeql/eslint-plugin": patch
---

An error in a TypeORM query builder is now underlined where it is, instead of at the whole query:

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

An error that isn't in a condition, such as a column that the entity has and the table doesn't, is underlined at `getMany`. In a Kysely query, that is `execute`, or the `sql` part when there is only one.

If you turned such an error off with an `eslint-disable-next-line` comment, move the comment to the line above the new place.
