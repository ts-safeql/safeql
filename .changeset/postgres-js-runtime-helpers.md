---
"@ts-safeql/plugin-postgres-js": patch
---

Accept Postgres.js helpers such as `sql(row)` and `sql(ids)` when the value is only known at runtime, such as a function parameter. SafeQL now checks the columns in the row's type, and skips the query when the type doesn't have them.

```ts
type Person = { id: number; name: string };

// 🔴 Before: The type "Helper<Person, []>" has no corresponding PostgreSQL type
// 🟢 After:  no error
const insert = (person: Person) => sql`INSERT INTO person ${sql(person)}`;
```

Credits: @abrahamguo (#926)
