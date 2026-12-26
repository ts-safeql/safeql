---
"@ts-safeql/eslint-plugin": patch
---

An override for a domain now also applies to the columns of a function in `FROM`, so the ids it returns keep the type you gave them.

```ts
// CREATE DOMAIN member_id AS int
// overrides: { types: { member_id: "MemberId" } }
// before: { id: number | null }
// after:  { id: MemberId | null }
sql`SELECT x.id FROM list_members() x`;
```

The same goes for other results that PostgreSQL keeps in the domain, such as a `UNION`, a scalar subquery, `COALESCE` or a cast to it. With `checkUnions`, a text domain's columns also get the values its `CHECK` allows.
