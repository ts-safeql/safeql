---
"@ts-safeql/eslint-plugin": patch
---

A misspelled key of a JSON column is now an error in your editor when the column's JSON Schema has `"additionalProperties": false`. SafeQL typed the key as `any`, so every annotation passed, although the value is always `null`:

```ts
// The schema of item.detail allows only the key "color".
// 🔴 Before: no error
// 🟢 After: color is null, not string
sql<{ color: string }>`SELECT detail -> 'colour' AS color FROM item`;
```

This covers keys read with `->` and `#>`, also in nested objects.
