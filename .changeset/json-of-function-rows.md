---
"@ts-safeql/eslint-plugin": patch
---

JSON built from a row that a function in `FROM` returns now has the type of each field instead of `any`, so a typo or a missing null check in your code is caught.

```ts
// before: { member: { id: any; name: any } }
// after:  { member: { id: number | null; name: string | null } }
sql`SELECT to_jsonb(m) AS member FROM list_members() m`;
```

This covers functions that return a table's rows or a composite type and whose body SafeQL doesn't read, such as PL/pgSQL functions. A `WHERE` that compares a column of such a row, as in `WHERE m.id = 1`, now also makes that column non-null.
