---
"@ts-safeql/eslint-plugin": patch
---

`MERGE ... RETURNING` no longer adds a `null` to a nullable column when every action writes a non-null value to it, as `INSERT` and `UPDATE` already do.

```ts
// before: { nickname: string | null }
// after:  { nickname: string }
sql`
  MERGE INTO member m USING member_import s ON m.id = s.id
  WHEN MATCHED THEN UPDATE SET nickname = s.name
  WHEN NOT MATCHED THEN INSERT (id, nickname) VALUES (s.id, s.name)
  RETURNING m.nickname
`;
```
