---
"@ts-safeql/plugin-slonik": patch
"@ts-safeql/zod-annotator": patch
---

Correct Zod schemas in Slonik queries are no longer reported, and a fix keeps the parts of your schema that were right.

```ts
// role is an enum column, bio can be null
sql.type(
  z.object({ role: z.enum(["admin", "member"]), bio: z.string().max(200) }),
)`SELECT role, bio FROM person`;

// before: rewritten with z.union([z.any(), z.any()]) for role, and without .max(200)
// now: only bio is wrong, and becomes z.string().max(200).nullable()
```

- Schemas for enum, literal and nullable boolean columns are accepted, and so are schemas that change values, such as `.transform()` and `z.coerce`.
- A schema passed by name, or a wrong field with its own checks, is reported without a fix instead of being rewritten.
- Range columns accept the object Slonik returns for them.
- The schema of `sql.prepared` is checked like the one of `sql.type`.
