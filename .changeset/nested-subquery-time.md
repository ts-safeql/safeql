---
"@ts-safeql/eslint-plugin": patch
---

Queries with nested subqueries, such as an ORM's nested relation filters, no longer slow down your editor. Each extra level of `EXISTS` or `id = (SELECT ...)` could double the time to check the query, or worse.

```ts
// before: 16 levels like this took about 4 seconds
// after:  about 10 milliseconds
sql`
  SELECT id FROM team t WHERE EXISTS (
    SELECT 1 FROM member m WHERE m.team_id = t.id AND EXISTS (
      SELECT 1 FROM note n WHERE n.member_id = m.id AND EXISTS (...)
    )
  )
`;
```

A nullable column is also non-null in more queries that compare it with the rows of a function.
