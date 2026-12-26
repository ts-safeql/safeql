---
"@ts-safeql/eslint-plugin": patch
---

You can check a value for `null` after you put it in a Slonik fragment. The new error for a `null` written into a `NOT NULL` column leaves out fragments held in a variable, because SafeQL can't tell whether you checked the value in between.

```ts
const values = sql.fragment`(${name})`; // name: string | null
if (name === null) return;
await pool.query(sql.unsafe`INSERT INTO member (name) VALUES ${values}`); // no error
```

A value written directly in the query, or in a fragment inside it, is still reported.
