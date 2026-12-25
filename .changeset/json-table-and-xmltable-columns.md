---
"@ts-safeql/eslint-plugin": patch
---

Arrays and JSON built from the columns of `JSON_TABLE` or `XMLTABLE` now have the types you declared in the query, instead of `unknown` or `any`.

```ts
// before: { quantities: unknown[] | null; lines: { qty: any }[] | null }
// after:  { quantities: (number | null)[] | null; lines: { qty: number | null }[] | null }
sql`
  SELECT array_agg(j.qty) AS quantities, jsonb_agg(j) AS lines
  FROM item i, JSON_TABLE(i.payload, '$[*]' COLUMNS (qty int PATH '$.qty')) j
`;
```

A column declared with a domain now also uses the domain's override, and a `WHERE` that compares a column, as in `WHERE j.qty > 0`, makes it non-null.
