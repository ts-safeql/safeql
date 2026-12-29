---
"@ts-safeql/plugin-slonik": patch
---

Accept correct schemas for enums, literals and `.transform()`, and keep checks such as `.max(200)` when `eslint --fix` changes a schema.

```ts
// 🔴 Before: reported
// 🟢 After:  no error
sql.type(z.object({ role: z.enum(["admin", "member"]) }))`SELECT role FROM person`;
```
