---
"@ts-safeql/eslint-plugin": patch
---

More PostgreSQL functions return a non-null type when their arguments can't be null, so you don't have to handle a `null` that never comes. This covers `format`, `position`, `make_interval`, `age`, `AT TIME ZONE`, `jsonb_array_length`, `ts_rank`, `set_config` and many others.

```ts
// before: { label: string | null; utc: Date | null }
// after:  { label: string; utc: Date }
sql`SELECT format('#%s', id) AS label, joined_at AT TIME ZONE 'UTC' AS utc FROM member`;
```
