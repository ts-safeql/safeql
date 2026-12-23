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

// before: role was reported whatever you wrote, and the fix dropped .max(200)
// now: role is accepted, and the fix only adds .nullable() after .max(200)
```

- Schemas for enum, literal and nullable boolean columns are accepted, and so are schemas that change a value with `.transform()`.
- A fix changes only the wrong fields. When it would have to drop a check, a custom message, a comment or a shared schema, SafeQL reports the mismatch and leaves the code to you.
- Range columns accept the object Slonik returns for them.
- The schema of `sql.prepared` is checked like the one of `sql.type`.
