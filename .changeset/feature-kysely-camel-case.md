---
"@ts-safeql/plugin-kysely": minor
---

Check builder chains that contain `sql` in projects that use `CamelCasePlugin`. Set `kysely({ builder: true, camelCase: true })`.

```ts
// 🔴 Before: column "firstName" does not exist
// 🟢 After:  no error
db.selectFrom("person")
  .select(["firstName", sql<string>`upper(first_name)`.as("loudName")])
  .execute();
```
