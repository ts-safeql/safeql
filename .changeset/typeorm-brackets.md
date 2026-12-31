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

Brackets that come from a function or a constant are checked too, and an error in them is underlined where you add them. A query is still skipped when its brackets add conditions in an `if` or a loop.

A condition function that sets a value in a `const`, such as `const added = qb.setParameter("age", 18)`, no longer gets a false error.
