---
"@ts-safeql/generate": patch
"@ts-safeql/eslint-plugin": patch
---

Type `alias.*` of a `VALUES` list in `FROM` column by column, so the columns selected after it keep their own types instead of shifting onto its columns. A qualified column now only takes its type from the source it names, a star that can't be fully described keeps a slot for each of its columns, and `VALUES` columns are non-null when every row's value is, or when an inner join's `ON` equality or `USING` makes them so.
