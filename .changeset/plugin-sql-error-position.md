---
"@ts-safeql/eslint-plugin": patch
---

An error in the SQL that a plugin builds for a function call is now reported at the call. It was reported on a later line, or crashed ESLint near the end of the file:

```ts
// 🔴 Before: RangeError: Index out of range
// 🟢 After:  Invalid Query: column "team" does not exist
db.run("member");
```

This also fixes a crash with TypeORM and Kysely query builders when the SQL ends too early, such as `.where("m.id =")`. A name from the error is now marked only where it is a whole word, so an unknown alias `m` is no longer marked inside `members`.

Credits: @abrahamguo (#940)
