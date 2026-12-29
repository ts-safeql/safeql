---
"@ts-safeql/plugin-slonik": patch
---

Fix the type of an array of an enum, which Slonik returns as text. If you registered your own parser for one, set `"_mood": "any"` in `overrides.types`, so your schema is accepted.

```ts
// 🔴 Before: reported, an array was expected
// 🟢 After:  no error
sql.type(z.object({ moods: z.string() }))`SELECT moods FROM review`;
```
