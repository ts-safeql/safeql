---
"@ts-safeql/eslint-plugin": patch
---

An array collected from a function in `FROM`, such as `jsonb_array_elements_text()` or your own PL/pgSQL function, now has a typed element instead of `unknown`, so you can use its items without a cast.

```ts
// before: { tags: unknown[] | null }
// after:  { tags: (string | null)[] | null }
sql`SELECT array_agg(tag) AS tags FROM item, jsonb_array_elements_text(item.tags) AS tag`;
```

The items are non-null when `WHERE` removes the nulls.
