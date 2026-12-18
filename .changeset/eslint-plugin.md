---
"@ts-safeql/eslint-plugin": major
---

A new engine infers query types. Types are more precise, and columns that can be null at run time now include `null`. Run `eslint --fix` to update your annotations.

SafeQL reads SQL with its own parser, so you no longer install `libpg-query`, and it supports PostgreSQL 18 and 19. A few types change on purpose, such as `SELECT ${id}`, which is now `string`. The [migration guide](https://safeql.dev/guide/migrating-to-v6) lists each one.
