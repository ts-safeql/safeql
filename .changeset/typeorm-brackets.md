---
"@ts-safeql/plugin-typeorm": patch
---

Conditions in `Brackets` and `NotBrackets` of a TypeORM query builder are now checked. SafeQL used to skip the whole query:

```ts
members
  .createQueryBuilder("m")
  .where(
    new Brackets((qb) => {
      // 🔴 Before: no error
      // 🟢 After: column m.nmae does not exist
      qb.where("m.nmae = :name", { name }).orWhere("m.nickname = :name", { name });
    }),
  )
  .getMany();
```

A query is still skipped when its brackets add conditions in an `if` or a loop.
