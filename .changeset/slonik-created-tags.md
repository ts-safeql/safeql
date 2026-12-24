---
"@ts-safeql/plugin-slonik": patch
"@ts-safeql/plugin-utils": patch
"@ts-safeql/zod-annotator": patch
---

Queries on a tag you make with Slonik's `createSqlTag()` are now checked, so a wrong column or schema is an error in your editor instead of a failure when the query runs.

```ts
export const sql = createSqlTag({
  typeAliases: { id: z.object({ id: z.number() }) },
});

// before: not checked
// now: Zod schema does not match query result. Expected: z.object({ name: z.string() })
sql.typeAlias("id")`SELECT name FROM customer`;
```

Schemas written with `zod/mini` are checked as well, and fixes to them use its style, such as `z.nullable(z.string())`. If you give a tag its own `typeParsers`, describe them with `overrides.types`, as you do for a pool.
