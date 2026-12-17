---
"@ts-safeql/eslint-plugin": major
---

The rule infers types with a new engine. Many columns are more precise: interpolated values keep their TypeScript nullability, and under `GROUP BY`, `array_agg(name)` is non-null, as is `max` of a non-null column. Columns that can be null at runtime now include `null`. Each database type is typed the way the driver returns it: `money`, `bit`, geometric, range, `xml` and other text-returned types are `string`, `oid` is `number`, and dates inside JSON are `string`.

Errors name their cause: a refused database connection, the migration file that failed, and the plugin whose connection failed. An annotation on a query with no result columns reports `Actual: No result columns`.

`libpg-query` now comes with the plugin, so you no longer install it yourself. PostgreSQL 18 is supported. The rule no longer uses `@ts-safeql/generate`, which gets no more releases. Run `eslint --fix` to update annotations, and see the [migration guide](https://safeql.dev/guide/migrating-to-v6).
