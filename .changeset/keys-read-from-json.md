---
"@ts-safeql/eslint-plugin": minor
---

A key that a query reads out of JSON with `->`, `->>`, `#>` or `#>>` now has its real type. This works for JSON that SafeQL already knows the shape of: JSON built in the query or in a view, whole rows, and columns with a JSON Schema check.

```ts
// before: { name: any; id: string | null }
// after:  { name: string; id: string }
sql`SELECT to_jsonb(m) -> 'name' AS name, to_jsonb(m) ->> 'id' AS id FROM member m`;
```

A key that can be missing or null, or an item of an array, still has `| null`. A key SafeQL doesn't know, and any key of a plain `jsonb` column, is typed as before.
