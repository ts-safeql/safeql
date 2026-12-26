---
"@ts-safeql/eslint-plugin": patch
---

Built-in functions no longer add a `null` that can't happen when PostgreSQL converts their arguments, such as `substring()` of a `varchar` or `trunc()` of a `real`.

```ts
// before: { initials: string | null }
// after:  { initials: string }
sql`SELECT substring(name FROM 1 FOR 2) AS initials FROM item`; // name varchar(50) NOT NULL
```

A comparison with such a call in `WHERE` also makes its nullable argument non-null.
