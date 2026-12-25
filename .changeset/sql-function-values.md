---
"@ts-safeql/eslint-plugin": patch
---

A call to your own `LANGUAGE sql` function that returns one value no longer adds a `null` that can't happen.

```ts
// CREATE FUNCTION member_count() RETURNS bigint
// LANGUAGE sql AS $$ SELECT count(*) FROM member $$;

// before: { total: string | null }
// after:  { total: string }
sql`SELECT member_count() AS total`;
```

The value stays nullable when the function can find no row, or when an argument you pass can make it `NULL`.
