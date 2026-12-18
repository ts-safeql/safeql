---
"@ts-safeql/eslint-plugin": major
---

The rule infers types with a new engine. Many columns are more precise: interpolated values keep their TypeScript nullability, and under `GROUP BY`, `array_agg(name)` is non-null, as is `max` of a non-null column. Columns that can be null at runtime now include `null`. Each database type is typed the way the driver returns it: `money`, `bit`, geometric, range, `xml` and other text-returned types are `string`, `oid` is `number`, and dates inside JSON are `string`.

A parameter typed as a union of strings works in every position with an enum column: in `INSERT`, `UPDATE`, `IS DISTINCT FROM`, `= ANY(...)` and others. Each value is checked against the type PostgreSQL expects there. If PostgreSQL cannot tell the type, as in `${role} IS NULL`, its error is reported, because the query fails at run time too.

A number or an array selected as it is, as in `SELECT ${id}`, is typed `string`, because drivers send it without a type and Postgres returns text. Write `${id}::int` to get a `number`. A query that PostgreSQL rejects without that type, such as `jsonb_build_object('id', ${id})`, is reported, because it fails at run time too. Prisma's raw queries keep the types, since Prisma 6 and earlier send them.

Errors name their cause: a refused database connection, the migration file that failed, and the plugin whose connection failed. When SafeQL and the ESLint parser load different TypeScript versions, the rule stops and says so. An annotation on a query with no result columns reports `Actual: No result columns`.

The plugin reads SQL with its own parser, built from PostgreSQL's grammar, so you no longer install `libpg-query`. It watches migration folders with Node's own file watcher, so `chokidar` is no longer installed either. Glob patterns in `tag`, `wrapper` and type overrides are matched by SafeQL itself. They work as before, except that `/` is an ordinary character, number ranges such as `{1..3}` are not expanded, and a part of `{a,b}` no longer joins the text after the braces to form a group, as in `{@,+}(a|b)`. PostgreSQL 18 and 19 are supported. The rule no longer uses `@ts-safeql/generate`, which gets no more releases. Run `eslint --fix` to update annotations, and see the [migration guide](https://safeql.dev/guide/migrating-to-v6).
