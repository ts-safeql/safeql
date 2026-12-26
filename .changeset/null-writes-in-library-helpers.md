---
"@ts-safeql/eslint-plugin": patch
"@ts-safeql/plugin-utils": patch
"@ts-safeql/plugin-kysely": patch
"@ts-safeql/plugin-postgres-js": patch
---

Writing a value that can be `null` into a `NOT NULL` column is now also an error in your editor when it goes through a Postgres.js or Kysely helper, instead of a failure when the query runs.

```ts
function addMember(name: string | null) {
  // null value in column "name" of relation "member" violates not-null constraint
  return sql`INSERT INTO member ${sql({ name })}`;
}
```

This covers rows written inside `sql(...)` with Postgres.js, and `sql.val(value)` and values inside nested `sql` fragments with Kysely.
