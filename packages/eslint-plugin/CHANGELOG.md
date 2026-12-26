# @ts-safeql/eslint-plugin

## 6.2.0

### Minor Changes

- 5886f20: Postgres.js queries that choose a fragment with `? :`, such as an optional filter, are now checked. Before, they were reported as invalid.

  ```ts
  sql<{ id: number }[]>`
    SELECT id FROM users ${name ? sql`WHERE name = ${name}` : sql``}
  `;
  ```

  SafeQL checks every version the query can have. An error in only some of them says when it happens: ``column "nam" does not exist (when `name`)``.

  Plugins can set `checksChoices: true` to get the same.

- 9154ecf: Postgres.js queries that choose a fragment with `&&`, `||` or `??` are now checked in every version, as with `? :`:

  ```ts
  sql`INSERT INTO users (name, role) VALUES (${name}, ${role ?? sql`DEFAULT`})`;
  ```

  A value helper that may be left out works too, such as `${tags ? sql.array(tags) : null}`.

- 2f6f2e3: A `json` or `jsonb` column that the database checks against a JSON Schema is now typed from that schema instead of `any`. There is nothing to configure: SafeQL reads the `CHECK` constraint that the [pg_jsonschema](https://github.com/supabase/pg_jsonschema) extension enforces.

  ```sql
  CREATE TABLE member (
    profile jsonb NOT NULL CHECK (jsonb_matches_schema('{
      "type": "object",
      "properties": { "name": { "type": "string" }, "age": { "type": "integer" } },
      "required": ["name"]
    }', profile))
  );
  ```

  ```ts
  // before: { profile: any }
  // after:  { profile: { name: string; age?: number } }
  sql`SELECT profile FROM member`;
  ```

  If your database already has such a constraint, an annotation of that column that differs from the schema is now reported, with the schema's type offered as the fix. `overrides.columns` keeps a type of your own.

- 2242840: Kysely projects that use `CamelCasePlugin` can now have their builder chains checked. Set `camelCase: true`, and SafeQL names tables and columns the way the plugin does.

  ```ts
  // eslint.config.js: plugins: [kysely({ builder: true, camelCase: true })]

  db.selectFrom("person")
    .select(["firstName", sql<string>`upper(first_name)`.as("loudName")])
    .execute();
  ```

  The option also applies to raw `sql` queries and Kysely migrations. Without it, builder chains in these projects are still skipped.

- 1219ba4: A `null` that a Postgres.js fragment writes to a `NOT NULL` column is now reported, as it already was outside a fragment:

  ```ts
  sql`UPDATE users SET ${sql`name = ${name}`} WHERE id = ${id}`; // name: string | null
  ```

  Other errors in a fragment point to the exact place in it. A result type that lists a `null` the query never returns is reported too, as in ``sql`coalesce(email, ${"none"})` ``.

  Plugins can return a nested template as `template` from `onExpression` to get the same.

- 72819eb: Conditions that ask the same thing in different ways now switch a query's fragments together. In this query, `teams.name` is only selected when `teams` is joined, so no error is reported:

  ```ts
  sql`
    SELECT users.id ${mode === "full" ? sql`, teams.name` : sql``}
    FROM users ${mode !== "full" ? sql`` : sql`JOIN teams ON teams.id = users.team_id`}
  `;
  ```

  SafeQL understands `===`, `==`, `!`, `&&`, `||`, `Boolean(...)` and checks for `null`. An error lists only the conditions it needs, such as ``(when `name` and `exact`)``.

- 5ec3591: The result type of a Postgres.js query with an optional column is now checked. It is a union with a type for each version of the query:

  ```ts
  sql<{ id: number }[] | { id: number; name: string }[]>`
    SELECT id ${full ? sql`, name` : sql``} FROM users
  `;
  ```

  You can also write it as one type with an optional field: `{ id: number; name?: string }[]`.

### Patch Changes

- 0161167: An array collected from a function in `FROM`, such as `jsonb_array_elements_text()` or your own PL/pgSQL function, now has a typed element instead of `unknown`, so you can use its items without a cast.

  ```ts
  // before: { tags: unknown[] | null }
  // after:  { tags: (string | null)[] | null }
  sql`SELECT array_agg(tag) AS tags FROM item, jsonb_array_elements_text(item.tags) AS tag`;
  ```

  The items are non-null when `WHERE` removes the nulls.

- 7981c32: Taking the nulls out of an array with `array_remove(xs, NULL)` now gives an array without `null`, so you don't have to filter it again in your code.

  ```ts
  // before: { teams: (number | null)[] }
  // after:  { teams: number[] }
  sql`SELECT array_remove(array_agg(team_id), NULL) AS teams FROM member GROUP BY name`;
  ```

- fc135c9: An array of a domain now has the type the `postgres` driver returns, so code that passes lint no longer fails on real rows. The driver can't parse these arrays, so each element arrives as text.

  ```ts
  // CREATE DOMAIN rating AS int
  // before: { ratings: number[] }
  // after:  { ratings: string[] }
  sql`SELECT ratings FROM member`; // ["4", "5"]
  ```

  To get numbers, cast the array to its base type: `ratings::int[]`. An override for the domain or its base type still applies.

- 0a8e8dd: More PostgreSQL functions return a non-null type when their arguments can't be null, so you don't have to handle a `null` that never comes. This covers `format`, `position`, `make_interval`, `age`, `AT TIME ZONE`, `jsonb_array_length`, `ts_rank`, `set_config` and many others.

  ```ts
  // before: { label: string | null; utc: Date | null }
  // after:  { label: string; utc: Date }
  sql`SELECT format('#%s', id) AS label, joined_at AT TIME ZONE 'UTC' AS utc FROM member`;
  ```

- 9a82269: Comparing `citext` columns no longer adds a `null` that can't happen, so you don't have to handle it or cast to `text`.

  ```ts
  // before: { match: boolean | null }
  // after:  { match: boolean }
  sql`SELECT email = 'ann@example.com' AS match FROM member`;
  ```

  A nullable `citext` column is also non-null when `WHERE` or an inner join requires it to match.

- 0ffaeee: Converting a column with a function such as `date()` or `int4()` no longer adds a `null` that can't happen, so it gives the same type as the cast.

  ```ts
  // before: { day: Date | null; members: string }
  // after:  { day: Date; members: string }
  sql`SELECT date(created_at) AS day, count(*) AS members FROM member GROUP BY date(created_at)`;
  ```

  `xmlconcat()` of a `NOT NULL` column is also non-null.

- f0e62c9: Built-in functions no longer add a `null` that can't happen when PostgreSQL converts their arguments, such as `substring()` of a `varchar` or `trunc()` of a `real`.

  ```ts
  // before: { initials: string | null }
  // after:  { initials: string }
  sql`SELECT substring(name FROM 1 FOR 2) AS initials FROM item`; // name varchar(50) NOT NULL
  ```

  A comparison with such a call in `WHERE` also makes its nullable argument non-null.

- 4b46442: Arrays of enums in Kysely and Slonik projects, and `numeric[]` in Kysely projects, now have the type `node-postgres` returns, so code that passes lint no longer fails on real rows.

  ```ts
  // moods is a mood[] column, which node-postgres returns as "{sad,happy}"
  sql<{ moods: string }>`SELECT moods FROM review`;
  ```

  - An array of an enum is a `string` with Slonik and with Kysely's `PostgresDialect`.
  - `numeric[]` is `number[]` with Kysely's `PostgresDialect`.
  - If you use `pg` directly, set the new `"enum[]": "string"` key in `overrides.types`.
  - If you registered your own parser for an array of an enum, its queries are reported until you set that array's type in `overrides.types`, such as `"_mood": "Mood[]"`.

- a2a716b: Linting is faster: SafeQL's own work on each query takes a little over half the time it did. It now looks up which function or operator a query means once per database, instead of every time a query uses it.
- 0b160f6: `IN (SELECT ...)`, `NOT IN (SELECT ...)`, and `ANY` or `ALL` over a subquery no longer add a `null` that can't happen, so you don't have to handle it or wrap the test in `COALESCE`.

  ```ts
  // before: { id: number; leads: boolean | null }
  // after:  { id: number; leads: boolean }
  sql`SELECT m.id, m.id IN (SELECT t.lead_id FROM team t WHERE t.lead_id IS NOT NULL) AS leads FROM member m`;
  ```

  The test stays nullable when the value or the subquery's column can be null.

- 1c54f84: JSON built from a row that a function in `FROM` returns now has the type of each field instead of `any`, so a typo or a missing null check in your code is caught.

  ```ts
  // before: { member: { id: any; name: any } }
  // after:  { member: { id: number | null; name: string | null } }
  sql`SELECT to_jsonb(m) AS member FROM list_members() m`;
  ```

  This covers functions that return a table's rows or a composite type and whose body SafeQL doesn't read, such as PL/pgSQL functions. A `WHERE` that compares a column of such a row, as in `WHERE m.id = 1`, now also makes that column non-null.

- e00c893: Arrays and JSON built from the columns of `JSON_TABLE` or `XMLTABLE` now have the types you declared in the query, instead of `unknown` or `any`.

  ```ts
  // before: { quantities: unknown[] | null; lines: { qty: any }[] | null }
  // after:  { quantities: (number | null)[] | null; lines: { qty: number | null }[] | null }
  sql`
    SELECT array_agg(j.qty) AS quantities, jsonb_agg(j) AS lines
    FROM item i, JSON_TABLE(i.payload, '$[*]' COLUMNS (qty int PATH '$.qty')) j
  `;
  ```

  A column declared with a domain now also uses the domain's override, and a `WHERE` that compares a column, as in `WHERE j.qty > 0`, makes it non-null.

- 5c8cad4: `MERGE ... RETURNING` no longer adds a `null` to a nullable column when every action writes a non-null value to it, as `INSERT` and `UPDATE` already do.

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

- 4a79418: A column compared inside `NOT (...)` no longer keeps a `null` that can't happen, the same as without the `NOT`.

  ```ts
  // before: { nickname: string | null }
  // after:  { nickname: string }
  sql`SELECT nickname FROM member WHERE NOT (nickname = 'al')`;
  ```

- 2e18050: A column checked with `NOT (x IS NULL)` or `x IS DISTINCT FROM NULL` no longer keeps a `null` that can't happen, the same as with `x IS NOT NULL`.

  ```ts
  // before: { nickname: string | null }
  // after:  { nickname: string }
  sql`SELECT nickname FROM member WHERE NOT (nickname IS NULL)`;
  ```

- 2a363bd: Queries with nested subqueries, such as an ORM's nested relation filters, no longer slow down your editor. Each extra level of `EXISTS` or `id = (SELECT ...)` could double the time to check the query, or worse.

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

- ae111e8: A value that can be `null` written into a `NOT NULL` column is now an error in your editor, instead of a failure when the query runs.

  ```ts
  const name: string | null = form.name;

  // null value in column "name" of relation "member" violates not-null constraint
  sql`INSERT INTO member (name) VALUES (${name})`;
  ```

  A few more results also lose their `| null`: `RETURNING` columns joined with `ON` in `UPDATE ... FROM`, `DELETE ... USING` and `MERGE`, and the functions `array_positions()`, `string_to_array()`, `array_shuffle()`, `array_sample()` and `json_agg_strict()`.

- 34fe937: Writing a value that can be `null` into a `NOT NULL` column is now also an error in your editor when it goes through a Postgres.js or Kysely helper, instead of a failure when the query runs.

  ```ts
  function addMember(name: string | null) {
    // null value in column "name" of relation "member" violates not-null constraint
    return sql`INSERT INTO member ${sql({ name })}`;
  }
  ```

  This covers rows written inside `sql(...)` with Postgres.js, and `sql.val(value)` and values inside nested `sql` fragments with Kysely.

- 42e996f: A subquery that selects `*` from a single column now has that column's type inside JSON, so the type matches the value you get back.

  ```ts
  // before: { stats: { latest: { id: number } | null } }
  // after:  { stats: { latest: number | null } }
  sql`
    WITH latest AS (SELECT id FROM item ORDER BY id DESC LIMIT 1)
    SELECT jsonb_build_object('latest', (SELECT * FROM latest)) AS stats
  `;
  ```

  The same goes for the items of `ARRAY(SELECT t.* ...)`.

- 30aaa4f: An override for a domain now also applies to the columns of a function in `FROM`, so the ids it returns keep the type you gave them.

  ```ts
  // CREATE DOMAIN member_id AS int
  // overrides: { types: { member_id: "MemberId" } }
  // before: { id: number | null }
  // after:  { id: MemberId | null }
  sql`SELECT x.id FROM list_members() x`;
  ```

  The same goes for other results that PostgreSQL keeps in the domain, such as a `UNION`, a scalar subquery, `COALESCE` or a cast to it. With `checkUnions`, a text domain's columns also get the values its `CHECK` allows.

- 2d3527c: A nullable column is non-null in `RETURNING` when the statement itself sets it to a value that can't be null, so you don't have to handle a `null` that can't come back.

  ```ts
  // before: { deleted_at: Date | null }
  // after:  { deleted_at: Date }
  sql`UPDATE member SET deleted_at = now() WHERE id = ${id} RETURNING deleted_at`;
  ```

  This covers `INSERT`, `UPDATE` and `ON CONFLICT DO UPDATE`, and `WITH` queries that read their rows.

- 7cf7bcd: `COALESCE`, `GREATEST`, `LEAST` and `CAST` in `FROM` no longer add a `null` that can't happen.

  ```ts
  // before: { shown: string | null }
  // after:  { shown: string }
  sql`SELECT shown FROM member m, coalesce(m.nickname, m.name) AS shown`;
  ```

  The same goes for `ROWS FROM (...)` when every function in it returns one value.

- 2187e51: Slonik queries built from optional filters, lists and other queries are now checked, instead of being reported as invalid or skipped.

  ```ts
  // before: The type "BooleanExpressionSqlToken" has no corresponding PostgreSQL type
  // now: the query and its schema are checked
  sql.type(z.object({ id: z.number() }))`
    SELECT id FROM customer
    WHERE ${sql.and([name !== undefined && sql.fragment`name = ${name}`])}
  `;
  ```

  The same goes for `sql.or`, `sql.list`, `sql.join` and a query inside a query. A query whose filter or list comes from elsewhere, such as a function parameter, is skipped instead of reported.

  Queries with a plain value inside a `sql.fragment` are now checked as well, so you may see new errors. A value whose type differs from its column's, such as a `string` for a `uuid` column, is reported as it already is outside a fragment, and so are the query's Zod schema and null values. Use a helper or a cast: `${sql.uuid(id)}` or `${id}::uuid`.

- 5422380: A call to your own `LANGUAGE sql` function that returns one value no longer adds a `null` that can't happen.

  ```ts
  // CREATE FUNCTION member_count() RETURNS bigint
  // LANGUAGE sql AS $$ SELECT count(*) FROM member $$;

  // before: { total: string | null }
  // after:  { total: string }
  sql`SELECT member_count() AS total`;
  ```

  The value stays nullable when the function can find no row, or when an argument you pass can make it `NULL`.

- 094864d: Calling a type name such as `date()` or `text()` to convert text, a literal or any other value no longer adds a `null` that can't happen, so you don't have to rewrite it as a cast.

  ```ts
  // before: { first_day: Date | null; code: string | null }
  // after:  { first_day: Date; code: string }
  sql`SELECT date('2024-01-01') AS first_day, text(id) AS code FROM member`;
  ```

  A nullable column is also non-null when `WHERE` compares its converted value.

- 49f5877: Text search matches and distances no longer add a `null` that can't happen, so you don't have to handle it.

  ```ts
  // before: { matches: boolean | null }
  // after:  { matches: boolean }
  sql`SELECT search @@ to_tsquery('english', 'cat') AS matches FROM note`;
  ```

  The same goes for `<->` between points, `^@` on text, `-|-`, `&<` and `&>` on ranges, and `<<=` and `>>=` on network addresses. A nullable column is also non-null when `WHERE` requires it to match.

- 4b5f07d: A `UNION`, `INTERSECT`, `EXCEPT` or `VALUES` subquery inside JSON now has a type instead of `any`, so mistakes in how you use its value show up in your editor.

  ```ts
  // before: { names: any }
  // after:  { names: string[] }
  sql`SELECT to_jsonb(ARRAY(SELECT title FROM item UNION ALL SELECT label FROM tag)) AS names`;
  ```

  A `UNION` with a plain `NULL` also keeps the type of the other side inside JSON.

- b2f4100: An outer join to a PL/pgSQL, extension or built-in function that returns several columns no longer makes your table's `NOT NULL` columns nullable in `SELECT *`, so you don't have to handle a `null` that can't happen. The same goes for a subquery or CTE with such a join inside.

  ```ts
  // before: { id: number | null; name: string | null; currency: string | null; rate: string | null }
  // after:  { id: number; name: string; currency: string | null; rate: string | null }
  sql`SELECT m.*, r.* FROM member m LEFT JOIN current_rate(m.id) r ON true`;
  ```

  It also fixes a few columns that were typed non-null and could be `null`: the source's columns in `MERGE ... WHEN NOT MATCHED BY SOURCE ... RETURNING *` when the source calls such a function, and `old` and `new` columns read next to one on PostgreSQL 18.

- a60d80c: You can check a value for `null` after you put it in a Slonik fragment. The new error for a `null` written into a `NOT NULL` column leaves out fragments held in a variable, because SafeQL can't tell whether you checked the value in between.

  ```ts
  const values = sql.fragment`(${name})`; // name: string | null
  if (name === null) return;
  await pool.query(sql.unsafe`INSERT INTO member (name) VALUES ${values}`); // no error
  ```

  A value written directly in the query, or in a fragment inside it, is still reported.

- Updated dependencies [5886f20]
- Updated dependencies [2242840]
- Updated dependencies [77fef5e]
- Updated dependencies [34fe937]
- Updated dependencies [1219ba4]
- Updated dependencies [e4bbf51]
- Updated dependencies [2187e51]
  - @ts-safeql/plugin-utils@6.2.0

## 6.1.0

### Minor Changes

- 4ba0889: The incorrect type annotation error now shows only what differs, as a diff of the annotation (`-`) and the query's type (`+`). Matching columns collapse to a count, and nested objects show only their changed fields.
- 3f15501: More parameters and columns get the exact type PostgreSQL gives them, so there is less `| null` to handle.

  - Parameters in `SET (a, b) = ($1, $2)` take each column's nullability, as in a plain `SET`.
  - A nullable column filled by a parameter comes back non-null when the same parameter also fills a `NOT NULL` column.
  - `nextval()` is non-null.
  - With `checkUnions`, a text array whose CHECK limits its elements to a list is an array of those values, and a set operation over such columns keeps the list.
  - In `CASE col WHEN 'x' THEN col`, the arm's `col` is non-null.
  - With `checkUnions`, a domain built on a case-insensitive domain is a `string`, since PostgreSQL accepts other spellings of its CHECK list.

- f17919e: `SELECT * FROM my_function()` no longer types every column as nullable. For a set-returning `LANGUAGE sql` function, SafeQL reads the function's body, as it does for a view, so a function that returns `SETOF member` keeps the `NOT NULL` columns of `member` non-null.

  This covers `RETURNS SETOF`, `RETURNS TABLE`, OUT parameters and column definition lists, with text or `BEGIN ATOMIC` bodies. Columns stay nullable when the body can't be read, such as another language or more than one statement.

- a013ccc: More columns that can never be NULL lose their `| null`. Annotations written with the looser type are reported until `eslint --fix` updates them, or until you apply each suggestion when `enforceType` is `"suggest"`.

  - `DELETE` and `UPDATE` `RETURNING` columns are narrowed by `WHERE`, like `SELECT`.
  - Whole-row references such as `SELECT m FROM member m`.
  - Scalar subqueries that always return one row.
  - Expressions, `OR` branches, `IN (subquery)` and row `=` narrowed by `WHERE` and `HAVING`.
  - Aggregates under a `HAVING` that tests their value, like `HAVING count(*) > 0`.
  - `enum_range()`, `enum_first()`, `enum_last()`, `lower_inc()`, `upper_inc()`, `array_replace()`, and the `_strict` and `_unique` object aggregates.
  - SQL value functions in `FROM`, and the ordinality column of a scalar function.

  One type gets looser because it was wrong: an aggregate query without `GROUP BY` returns a row even with no input, so a `WHERE` filter no longer makes its values non-null.

- fd625ee: A column you join on with `USING` or `NATURAL JOIN` is no longer typed `| null`, just like a join written with `ON`.

  ```ts
  // before: { team_id: number | null }
  // after:  { team_id: number }
  sql`SELECT team_id FROM member JOIN request USING (team_id)`;
  ```

  `LEFT`, `RIGHT` and `FULL` joins are unchanged.

  This release also fixes a column typed non-null where PostgreSQL returns NULL. It happened for a computed value compared in `WHERE` or `ON`, in a database with its own implicit cast that turns NULL into a value.

### Patch Changes

- a9a8374: SafeQL stays correct in a database that defines its own cast, function or operator under a built-in name. Such a database could crash SafeQL, make a join on a `NOT NULL` foreign key nullable, or keep a schema change from being picked up.
- c0de2f1: Fix result types that said non-null where PostgreSQL returns NULL, or listed the wrong columns. Code that trusted them could fail at run time.

  - Keys under `ROLLUP`, `CUBE` and `GROUPING SETS`, inside `ROW(...)` and in outer queries.
  - A column of a table that shares its name with a table narrowed by a join's `ON` clause.
  - A timestamp cast to `time` or `timetz`, which is NULL for an infinite timestamp.
  - A window aggregate over a `RANGE` frame with an offset like `'1 month -29 days'`.
  - `path + path`.
  - A set-returning call in the select list beside a longer one in `GROUP BY`.
  - `MERGE ... RETURNING *` lists the source columns first.
  - `(value).*` on a composite gives one column per field.
  - `ARRAY(SELECT f FROM my_function() f)` is typed by the function's composite, not `unknown[]`.

- Updated dependencies [4ba0889]
  - @ts-safeql/plugin-utils@6.1.0

## 6.0.0

### Major Changes

- 5495b09: SafeQL v6 checks your queries with a new engine. Read the [release post](https://safeql.dev/blog/safeql-v6) for what changed and how to upgrade.

### Patch Changes

- Updated dependencies [5495b09]
  - @ts-safeql/plugin-utils@6.0.0

## 5.4.6

### Patch Changes

- 39d8566: Infer the type and nullability of `GREATEST` and `LEAST`, which return `NULL` only when every argument is `NULL`.
- 39d8566: Keep `->>` and `#>>` results nullable when their operands are known to be non-null, as in `COALESCE(data, '{}') ->> 'key'` or `data ->> 'key'` with `WHERE data IS NOT NULL`, since a missing key still returns `NULL`.

## 5.4.5

### Patch Changes

- 3f6812e: The `configs.useConfigFile` and `configs.connections()` helpers are now typed with ESLint's own config type, so they work inside ESLint's `defineConfig()` without type errors.

  The helper types come from ESLint's own type declarations, which ESLint ships from 9.10 on. On an older ESLint 9, install `@types/eslint` to get them.

## 5.4.4

### Patch Changes

- 193306e: Update bundled minimatch to address GHSA-g3hv-75wg-m249.

## 5.4.3

### Patch Changes

- edd26d3: Escape quotes, backslashes, and control characters in inferred string literal and enum types, and use the same escaping when comparing existing annotations.
- 7cee2fd: Update runtime dependencies, including the bundled `minimatch`, which picks up fixes for known `brace-expansion` vulnerabilities. The minimum `zod` version is now 4.6.7.
- d1f153e: Use the project directory's basename and a stricter identifier sanitizer when deriving the default shadow database name, so `migrationsDir` works on Windows and with special characters in the folder name. The generated name also stays within PostgreSQL's 63-byte identifier limit and includes the full project path in its discriminator.

## 5.4.2

### Patch Changes

- Updated dependencies [070ecf7]
  - @ts-safeql/plugin-utils@5.3.1

## 5.4.1

### Patch Changes

- 09fcf97: Validate the `<T>` annotation on raw `sql` fragments embedded in Kysely query-builder chains.

  SafeQL now checks that annotation against the type the database returns and autofixes it on a mismatch. A selection like ``sql<number>`name || bio`.as("credit_line")`` whose column is `string` gets flagged; a ``.where(sql<number>`bio is not null`)`` condition gets corrected to `boolean`. Conditions accept both `SqlBool` and `boolean`, and fragments wrapped in parentheses or `as` are checked like bare ones.

- 21e97b3: Point invalid-query errors at the offending identifier. When Postgres reports an unknown column, table, relation, type, or function, the squiggle now lands on that specific token instead of the whole query — most noticeably for Kysely builder chains, where the error previously underlined the entire embedded `sql` fragment.
- Updated dependencies [09fcf97]
  - @ts-safeql/plugin-utils@5.3.0

## 5.4.0

### Minor Changes

- 4aa9ca9: Add `@ts-safeql/plugin-kysely`, a first-class Kysely integration for SafeQL.

  The plugin validates Kysely raw `sql` templates and, when `kysely({ builder: true })` is enabled,
  raw SQL fragments inside Kysely query-builder chains. Pure Kysely builder queries stay covered by
  Kysely's own types; SafeQL focuses on the raw SQL it can reconstruct statically.

  Kysely TypeScript migrations can now build the shadow database used during validation, so SafeQL
  checks your queries against the schema your migrations actually produce — no separate database
  setup required.

  The shared plugin API now supports custom migration runners and non-template query resolution.
  Those hooks keep the ESLint rule generic while letting plugins teach SafeQL how each SQL library
  represents queries.

### Patch Changes

- 4f56bd9: Fix SQL type inference for nullable booleans, CTEs, and subselects.

  Nullable boolean expressions (for example `CASE WHEN … THEN col = 1 ELSE NULL END`) now infer `boolean | null` instead of being dropped. Columns selected through CTEs or subselects keep the nullability from their defining query, including after `LEFT JOIN`. Column references inside those scopes also resolve against the selected output name, not only an explicit alias.

- Updated dependencies [4aa9ca9]
  - @ts-safeql/plugin-utils@5.2.0

## 5.3.2

### Patch Changes

- db181a8: Fix a false "incorrect type annotation" error for columns whose names contain `", "`.

  The type-equality check normalized ordering by re-sorting comma-separated fragments of the serialized type, which split such column names apart. Combined with a `transform` (e.g. `"{type}[]"`), this could report two identical shapes as a mismatch. The serialized form is already canonical, so the redundant pass was removed.

## 5.3.1

### Patch Changes

- 99d16d6: Fix two JSON-related typing edge cases in SafeQL:

  - In `@ts-safeql/generate`, infer `->>` and `#>>` as `text` even when the left side type is not fully known, preventing generated `unknown` types inside JSON object/array expressions.
  - In `@ts-safeql/eslint-plugin`, treat `any` as a wildcard during expected/generated comparison so JSON columns typed as `any` no longer produce false mismatches against concrete annotations.

## 5.3.0

### Patch Changes

- 96549f6: Resolve template-literal types (and branded `Money`) to `text` when used as query parameters.

  A template-literal type such as `` `${number}` `` or `` `${string}` `` is a string at runtime but had no corresponding PostgreSQL type, so passing one as a parameter required a manual cast or an `overrides.types` entry. `checkType` now maps any template-literal type to `text` (and an array of them to `text[]`), mirroring how a plain `string` is handled. This also fixes branded `Money` (`` `${number}` & { __brand: "Money" } ``): the intersection branch resolves each member through `checkType`, and the `` `${number}` `` base now resolves to `text`, so the whole intersection maps to `text` with no change to the intersection helper. Intrinsic string-mapping types (`Uppercase<string>`, etc.) resolve to `text` as well, and an explicit `overrides.types` entry still takes precedence. Passing a template-literal value where an incompatible column type is expected is still reported, and a template-literal intersected with a conflicting base type (e.g. `` `${number}` `` & Date) is rejected.

- 96549f6: Resolve tuple types to their element type when used as query parameters.

  A tuple such as `NonEmptyArray<T>` (`[T, ...T[]]`) has no corresponding PostgreSQL type, so passing one as a parameter forced a manual `as T[]` cast, a `[...spread]`, or an `overrides.types` entry. `checkType` now resolves each element type of a tuple and, when they agree, maps the tuple to that element type's array (`T[]`) — mirroring how a real array is handled. Element resolution recurses, so branded elements like `NonEmptyArray<ID>` still map to `text[]`. An empty tuple, an all-null tuple, or a heterogeneous tuple whose elements map to conflicting PostgreSQL types is rejected, and an explicit `overrides.types` entry still takes precedence.

## 5.2.2

### Patch Changes

- 3673c42: Resolve branded types to their base type when used as query parameters.

  A branded type such as `string & { __brand: "ID" }` is a TypeScript intersection of a base primitive and one or more marker objects. Previously it had no corresponding PostgreSQL type, so passing one as a parameter forced a manual `as string` cast or an `overrides.types` entry. The intersection's base primitive is now used (the marker objects exist only in TypeScript), so branded values map to their underlying type automatically. This also covers arrays (`ID[]`) and nullable unions (`ID | null`). Passing a branded value against an incompatible column is still reported.

## 5.2.1

## 5.2.0

### Minor Changes

- 4568532: Publish the experimental Slonik plugin and tighten plugin resolution behavior.

  **`@ts-safeql/plugin-utils` (breaking for direct consumers of `PluginManager`):**

  - `resolveConnection`, `resolvePluginsSync`, `getCachedConnection`, and `evictPlugins` now require a `projectDir` argument so the plugin cache key is per-project.
  - `resolveConnection` is synchronous (it never did async work).

  **`@ts-safeql/eslint-plugin`:**

  - When multiple plugins are configured, `onTarget` resolves to the first plugin returning a non-`undefined` result instead of the last. This matches the documented "defer to the next plugin" contract.

### Patch Changes

- Updated dependencies [4568532]
  - @ts-safeql/plugin-utils@5.1.0

## 5.1.2

## 5.1.1

## 5.1.0

### Minor Changes

- 71d63b5: Smaller install: removed several `@ts-safeql/*` packages from runtime dependencies and inlined them into the published bundle.

  If you use `@ts-safeql/generate` directly, install `libpg-query` alongside it — it's now a peer dependency.

### Patch Changes

- Updated dependencies [71d63b5]
  - @ts-safeql/plugin-utils@5.0.1

## 5.0.0

### Major Changes

- 00b9904: BREAKING: Add ESLint 10 support to SafeQL.

### Minor Changes

- acd33af: Add experimental plugin API and AWS auth plugin

  - Experimental plugin system for extending SafeQL with custom behavior
  - First official plugin: `@ts-safeql/plugin-auth-aws` for AWS RDS IAM authentication

### Patch Changes

- Updated dependencies [00b9904]
- Updated dependencies [acd33af]
  - @ts-safeql/plugin-utils@5.0.0
  - @ts-safeql/connection-manager@4.2.1

## 4.2.0

### Minor Changes

- 604ed87: Add `enforceType` option to control whether type annotation issues are auto-fixed or suggested

  - `"fix"` (default): Auto-fixes type annotations when running with `--fix`
  - `"suggest"`: Provides suggestions instead of auto-fix (requires manual acceptance in IDE)

## 4.1.1

## 4.1.0

## 4.0.9

### Patch Changes

- 6176063: Add `typesVersions` to `package.json` to support projects using legacy `moduleResolution` settings (like `node` / `node10`) that do not support the `exports` field for subpath resolution.
- 3b980f9: Fix inference for array of enums (it now expands to the enum's members instead of `unknown[]`).
- ffa8033: Improve type inference for enum arrays and union types.

## 4.0.8

## 4.0.7

### Patch Changes

- a4409be: Fixed an issue where fields from LEFT JOIN LATERAL subqueries were incorrectly inferred as non-nullable.

## 4.0.6

### Patch Changes

- b41cc6e: update zod to v4
- 6d1a7dc: fixed an issue where json/b fields weren't transformed when using `fieldTransform`

## 4.0.5

### Patch Changes

- ad0b725: fixed an issue with nullable custom types in insert statements

## 4.0.4

## 4.0.3

## 4.0.2

## 4.0.1

### Patch Changes

- 0177905: Add support for namespace types in type annotations

## 4.0.0

### Major Changes

- b6fa80d: BREAKING: SafeQL now requires the latest minore releases of `libpg-query` which use WASM builds instead of native binaries. This change imporves compatibility across different platforms and eliminates native compilation issues.

## 3.6.12

### Patch Changes

- a15d97b: fix: Support type overrides in RETURNING clause (@oneofthezombies)

## 3.6.11

## 3.6.10

### Patch Changes

- faf639b: add support for basic js class inference

## 3.6.9

## 3.6.8

## 3.6.7

### Patch Changes

- 095297e: fixed an issue when dealing with non-column-references inside ctes
- 095297e: fixed an issue when comparing against an enum value

## 3.6.6

## 3.6.5

### Patch Changes

- b5f7c18: Fail SafeQL gracefully on fatal error

## 3.6.4

### Patch Changes

- 2017404: allow to pass conditional expression which involves null such as `condition ? col : null`

## 3.6.3

## 3.6.2

## 3.6.1

### Patch Changes

- e583c77: fixed an issue when dealing with AExpr and NullTest nodes

## 3.6.0

### Minor Changes

- d215453: Added support for literal inference. SafeQL will now be able to infer string literals from your queries:

  ```ts
  // Before:
  sql<{ col: string }>`SELECT ${"value"} FROM table`;
  sql<{ col: string }>`SELECT CASE WHEN ${condition} THEN 'a' ELSE 'b' END`;

  // After:
  sql<{ col: "value" }>`SELECT ${"value"} FROM table`;
  sql<{ col: "a" | "b" }>`SELECT CASE WHEN ${condition} THEN 'a' ELSE 'b' END`;
  ```

  This behavior could be disabled or adjusted in the `connections.inferLiterals`.

## 3.5.1

### Patch Changes

- 2e2f58d: fixed an issue where safeql would fail when comparing enum with string literals
- f4c9106: fixed an issue where typescript enums weren't processed properly in some cases

## 3.5.0

### Minor Changes

- f1a976d: **Improved Error Reporting** - Previously, errors could point to incorrect positions due to query transformations behind the scene. Now, errors align precisely with your source code, making debugging easier.

  **Better Type Handling** - String expressions previously required manual casting to work with stricter types like enums, often causing type errors. This update removes the need for manual casting by ensuring seamless compatibility.

  **Forceful Shadow Database Dropping** - When using the migrations strategy, shadow databases are now forcefully dropped (if supported). This is an internal improvement to prevent edge cases and ensure smoother migrations.

## 3.4.9

## 3.4.8

## 3.4.7

### Patch Changes

- 10a2bb4: fix: correct non nullable column consideration

## 3.4.6

## 3.4.5

## 3.4.4

## 3.4.3

### Patch Changes

- 07c746a: fixed an issue when trying to infer a union which contains boolean inside a type reference

## 3.4.2

### Patch Changes

- b095993: Move @typescript-eslint/utils from deps to peer deps

## 3.4.1

### Patch Changes

- a61b6a6: fixed an issue where SafeQL was unable to infer an array of union of literals

## 3.4.0

### Minor Changes

- 56c2683: Removed calls to createdb and dropdb and replaced them with SQL commands

## 3.3.2

## 3.3.1

### Patch Changes

- ad801a9: Format AggregateError accordingly

## 3.3.0

### Minor Changes

- 8162460: Support for `maxDepth` in `connections.targets` has been added, allowing deeper sql tag lookup when using `wrapper`:

  ```json
  {
    "connections": {
      "targets": [
        {
          "wrapper": "conn.query",
          "maxDepth": 2
        }
      ]
    }
  }
  ```

  This handles nested queries like: ``conn.query(...sql`SELECT id FROM users`)``

## 3.2.2

### Patch Changes

- 98d25c0: fixed "Cannot find module 'tsx/cjs/api'"

## 3.2.1

### Patch Changes

- c618872: fixed an issue with recursive custom column type that ends with "[]"

## 3.2.0

### Minor Changes

- 9c8ead2: This release introduces a lot of (internal) changes, but to be honest, I'm too lazy to write them all down so I'll mention the highlights:

  ### SafeQL supports Flat Config! 🎉

  You can now use SafeQL with the new ESLint [Flat Config](https://eslint.org/docs/latest/use/configure/configuration-files#configuration-file) API:

  ```js
  // eslint.config.js

  import safeql from "@ts-safeql/eslint-plugin/config";
  import tseslint from "typescript-eslint";

  export default tseslint.config(
    // ...
    safeql.configs.connections({
      // ...
    }),
  );
  ```

  ### SafeQL is now built for both ESM and CJS

  Up until now, I built SafeQL using only TSC (targeting CJS). In order to support both ESM and CJS, I had to use a different build system. I chose to use [unbuild](https://github.com/unjs/unbuild) because it's awesome.

## 3.1.0

### Minor Changes

- 56c956c: You can now modify the expected type for each table column. This could be useful when dealing with
  dynamic types such as JSONB or when you want to enforce a specific type for a column.

  ```json
  {
    // ...,
    "overrides": {
      "columns": {
        "table_name.column_name": "CustomType"
      }
    }
  }
  ```

  You can read more about it in the [documentation](https://safeql.dev/api/#connections-overrides-columns-optional)

### Patch Changes

- Updated dependencies [56c956c]
  - @ts-safeql/generate@3.1.0
  - @ts-safeql/shared@3.1.0
  - @ts-safeql/test-utils@0.0.16

## 3.0.2

### Patch Changes

- 240d993: fixed an issue where type reference was inferred incorrectly
  - @ts-safeql/generate@3.0.2
  - @ts-safeql/shared@3.0.2
  - @ts-safeql/test-utils@0.0.15

## 3.0.1

### Patch Changes

- 74547c2: Allow importing safeql.config.ts in ESM project using the `format` property:

  ```json
  {
    "rules": {
      "@ts-safeql/check-sql": [
        "error",
        {
          "useConfigFile": true,
          "format": "esm"
        }
      ]
    }
  }
  ```

  - @ts-safeql/generate@3.0.1
  - @ts-safeql/shared@3.0.1
  - @ts-safeql/test-utils@0.0.14

## 3.0.0

### Major Changes

- 649a592: Significantly improved the validation and type-inference of JSON/B expressions (e.g., jsonb_agg, json_build_object).

  Before:

  ```ts
  sql<{ rows: any[] }>`
    SELECT jsonb_agg(json_build_object('id', id, 'name', name)) AS rows
  `;
  ```

  After:

  ```ts
  sql<{ rows: { id: number; name: string }[] }>`
    SELECT jsonb_agg(json_build_object('id', id, 'name', name)) AS rows
  `;
  ```

### Patch Changes

- 7475acd: improve query type inference by AST lookup
- ad221c9: improved json/b type inference for subselects and aggregators
- 54de7d2: fixed json/b type inference bugs
- 3614126: fix build artifact
- Updated dependencies [649a592]
- Updated dependencies [7475acd]
- Updated dependencies [ad221c9]
- Updated dependencies [54de7d2]
- Updated dependencies [3614126]
  - @ts-safeql/generate@3.0.0
  - @ts-safeql/shared@3.0.0
  - @ts-safeql/test-utils@0.0.13

## 3.0.0-next.4

### Patch Changes

- 7475acd: improve query type inference by AST lookup
- Updated dependencies [7475acd]
  - @ts-safeql/generate@3.0.0-next.4
  - @ts-safeql/shared@3.0.0-next.4
  - @ts-safeql/test-utils@0.0.13-next.4

## 3.0.0-next.3

### Patch Changes

- fixed json/b type inference bugs
- Updated dependencies
  - @ts-safeql/generate@3.0.0-next.3
  - @ts-safeql/shared@3.0.0-next.3
  - @ts-safeql/test-utils@0.0.13-next.3

## 3.0.0-next.2

### Patch Changes

- fix build artifact
- Updated dependencies
  - @ts-safeql/test-utils@0.0.13-next.2
  - @ts-safeql/generate@3.0.0-next.2
  - @ts-safeql/shared@3.0.0-next.2

## 3.0.0-next.1

### Patch Changes

- improved json/b type inference for subselects and aggregators
- Updated dependencies
  - @ts-safeql/generate@3.0.0-next.1
  - @ts-safeql/shared@3.0.0-next.1
  - @ts-safeql/test-utils@0.0.13-next.1

## 3.0.0-next.0

### Major Changes

- Significantly improved the validation and type-inference of JSON/B expressions (e.g., jsonb_agg, json_build_object).

Before:

```ts
sql<{ rows: any[] }>`
  SELECT jsonb_agg(json_build_object('id', id, 'name', name)) AS rows
`;
```

After:

````ts
sql<{ rows: { id: number; name: string }[] }>`
  SELECT jsonb_agg(json_build_object('id', id, 'name', name)) AS rows
`;

### Patch Changes

- Updated dependencies
  - @ts-safeql/generate@3.0.0-next.0
  - @ts-safeql/shared@3.0.0-next.0
  - @ts-safeql/test-utils@0.0.13-next.0

## 2.0.3

### Patch Changes

- d1b88ff: fixed an issue when selecting from a subselect with a join
- Updated dependencies [d1b88ff]
  - @ts-safeql/generate@1.0.3

## 2.0.2

### Patch Changes

- 5e35a22: Improve join expressions detection
- Updated dependencies [5e35a22]
  - @ts-safeql/generate@1.0.2

## 2.0.1

### Patch Changes

- 0340f4c: feat: add `nullAsUndefined` and `nullAsOptional` connection options
- 895c4dc: select from subselect with alias should not throw internal error
- Updated dependencies [0340f4c]
- Updated dependencies [895c4dc]
  - @ts-safeql/generate@1.0.1

## 2.0.0

### Major Changes

- f874247: # Enhanced Nullability Checks

  Previously, SafeQL adopted an optimistic standpoint, presuming a returned column to be non-nullable until established otherwise. Albeit this assumption worked fine in a majority of situations, it occasionally led to false positives. To illustrate, let's take a case of `SELECT max(col) FROM ...`. Previously, such a query returned a non-nullable column, disregarding that the `max` function could return `null` if the result set contained no rows (unlike other functions such as `count`).

  ```ts
  // ❌ Previously, this would be considered non-nullable
  const result = await sql<{ max: number }>`SELECT max(col) FROM tbl WHERE FALSE`;

  // ✅ Now, this is considered nullable
  const result = await sql<{ max: number | null }>`SELECT max(col) FROM tbl WHERE FALSE`;

  // ✅✅ You could add a fallback via `coalesce` to make it non-nullable again
  const result = await sql<{ max: number }>`SELECT coalesce(max(col), '0') FROM tbl WHERE FALSE`;
````

Moreover, the nullability checks for WHERE clauses have been enhanced.

```ts
// ❌ Previously, SafeQL annotated a nullable column as null,
// even though it was checked for nullability:
const result = await sql<{ text_nullable: string | null }>`
  SELECT text_nullable FROM tbl WHERE text_nullable IS NOT NULL
`;

// ✅ Now, SafeQL accurately annotates the column as non-nullable
const result = await sql<{ text_nullable: string }>`
  SELECT text_nullable FROM tbl WHERE text_nullable IS NOT NULL
`;
```

### Patch Changes

- Updated dependencies [f874247]
- Updated dependencies [f874247]
  - @ts-safeql/generate@1.0.0
  - @ts-safeql/shared@0.2.0
  - @ts-safeql/test-utils@0.0.12

## 1.1.4

### Patch Changes

- ba02059: Add support for select statements with the following expression (type | null)[]

## 1.1.3

### Patch Changes

- 2e681c4: fixed type check when using derived type as override type

## 1.1.2

### Patch Changes

- c5b4af1: add support for custom type overrides
- Updated dependencies [c5b4af1]
  - @ts-safeql/generate@0.1.1
  - @ts-safeql/shared@0.1.1
  - @ts-safeql/test-utils@0.0.11

## 1.1.1

### Patch Changes

- 6c15534: fixed an issue where INSERT INTO with a null value was invalid

## 1.1.0

### Minor Changes

- 30965b2: add support for regex matching
- dc5ed22: add support for `skipTypeAnnotations`.

### Patch Changes

- 92ca1bd: fixed an issue where SafeQL throwed an error when inserting a nullable value into a nullable column
- Updated dependencies [30965b2]
  - @ts-safeql/generate@0.1.0
  - @ts-safeql/shared@0.1.0
  - @ts-safeql/test-utils@0.0.10

## 1.0.2

### Patch Changes

- d221910: ## Improved `connections.overrides.types`:

  Sometimes, the TypeScript type of the parameter (sql variable) is not the same as the type of the result. For example:

  ```ts
  import postgres from "postgres";
  import { sql } from "./sql";

  function run(value: postgres.Parameter<LocalDate>) {
    const result = sql<{ date: LocalDate }>`SELECT ${value}`;
    // ...
  }
  ```

  In this case, you can use the following syntax:

  ```json
  {
    "connections": {
      "overrides": {
        "types": {
          "date": {
            // the type of the parameter (can be a glob pattern)
            "parameter": "Parameter<LocalDate>",
            // the generated type
            "return": "LocalDate"
          }
        }
      }
    }
  }
  ```

## 1.0.1

### Patch Changes

- 77c060d: fix array type inference.
  change default time(tz) type to string.
- Updated dependencies [77c060d]
  - @ts-safeql/generate@0.0.15
  - @ts-safeql/shared@0.0.9
  - @ts-safeql/test-utils@0.0.9

## 1.0.0

### Major Changes

- 55c010d: After 7 months of development, I'm happy to announce the release of the first major version of SafeQL!

  # Breaking changes!

  Until now, the way to configure where SafeQL will look for the queries and how to transform them was in the connectio level. For instance:

  ```json
  {
    "connection": {
      "databaseUrl": "postgres://postgres:postgres@localhost:5432/my_database",
      "tagName": "sql",
      "transform": "{type}[]",
      "fieldTransform": "camel"
    }
  }
  ```

  While that was a good start, it was not flexible enough. For instance, if you wanted to use the same connection for multiple tags, you would have to duplicate the connection configuration over and over again.

  ```json
  {
    "connection": {
      // ...
      "name": "dataSource",
      "operators": ["query", "queryOne"]
    },
    "connection": {
      // ... the same connection as before
      "name": "conn",
      "operators": ["query", "queryOne"]
    }
  }
  ```

  To tackle this, a new property called `targets` will now hold all of the targets that should be checked. This way, you can have multiple targets for the same connection, with the ability to transform them differently.

  ```json
  {
    "connection": {
      // ...
      "targets": [
        {
          "tag": "sqlX",
          "transform": "{type}[]",
          "fieldTransform": "camel"
        },
        {
          // glob pattern is supported as well
          "wrapper": "dataSource.+(query|queryOne)",
          "transform": "{type}[]",
          "fieldTransform": "camel"
        }
      ]
    }
  }
  ```

  Migration guide:

  If you were using `name` and `operators` to define a target, you can now use the `wrapper` property instead:

  ```diff
  {
    "connection": {
      // ...
  -   "name": "dataSource",
  -   "operators": ["query", "queryOne"],
  -   "transform": "{type}[]",
  -   "fieldTransform": "camel"
  +   "targets": [
  +     {
  +       "wrapper": "dataSource.+(query|queryOne)",
  +       "transform": "{type}[]",
  +       "fieldTransform": "camel"
  +     }
  +   ]
    }
  }
  ```

  If you were using `tagName` to define a target, you can now use the `tag` property instead:

  ```diff
  {
    "connection": {
      // ...
  -   "tagName": "sql",
  -   "transform": "{type}[]",
  -   "fieldTransform": "camel"
  +   "targets": [
  +     {
  +       "tag": "sql",
  +       "transform": "{type}[]",
  +       "fieldTransform": "camel"
  +     }
  +   ]
    }
  }
  ```

### Patch Changes

- Updated dependencies [55c010d]
  - @ts-safeql/test-utils@0.0.8
  - @ts-safeql/generate@0.0.14
  - @ts-safeql/shared@0.0.8

## 0.0.29

### Patch Changes

- 647b69c: fixed an issue where expressions with `this` were ignored.

## 0.0.28

### Patch Changes

- 071ef8d: fixed an issue where domain types could potentially crash the plugin
- Updated dependencies [071ef8d]
  - @ts-safeql/generate@0.0.13

## 0.0.27

### Patch Changes

- 9ac7829: Properties ordering should not be taken into account when SafeQL compares between the expected and actual type annotations.
- Updated dependencies [9ac7829]
  - @ts-safeql/generate@0.0.12

## 0.0.26

### Patch Changes

- ac05926: return the actual error message with the duplicate columns on error
- 92505a1: add default type mapping when comparing TS types to PostgreSQL types.
- 92505a1: make "unsupported type" error more informative.
- Updated dependencies [ac05926]
- Updated dependencies [92505a1]
  - @ts-safeql/shared@0.0.7
  - @ts-safeql/generate@0.0.11
  - @ts-safeql/test-utils@0.0.7

## 0.0.25

### Patch Changes

- 5cf757a: add support for enums. for example, given the following schema:

  ```sql
  CREATE TYPE mood AS ENUM ('sad', 'ok', 'happy');

  CREATE TABLE person (
      ...,
      mood mood NOT NULL
  );
  ```

  we get the exact enum type:

  ```ts
  sql<{ mood: "sad" | "ok" | "happy" }[]>`SELECT mood FROM person`;
  ```

- Updated dependencies [5cf757a]
  - @ts-safeql/generate@0.0.10

## 0.0.24

### Patch Changes

- a16d812: update libpg-query peer dependency from (^13.2.5) to (>=13.2.5)

## 0.0.23

### Patch Changes

- c3b85b2: This change introduce two improvements:

  ## Support union of the same type inside a query

  Previously, this caused an error:

  ```ts
  type UnionOfStrings = "A" | "B";
  function run(sql: Sql, union: UnionOfStrings) {
    // ❌ Invalid Query: the type "UnionOfStrings" is not supported
    return sql`SELECT id FROM users WHERE name = ${union}`);
  }
  ```

  Now, this is supported:

  ```ts
  type UnionOfStrings = "A" | "B";
  function run(sql: Sql, union: UnionOfStrings) {
    // ✅ Valid Query
    return sql`SELECT id FROM users WHERE name = ${union}`);
  }
  ```

  Please note that this is only supported for unions of the same type. Meaning, this is still not supported:

  ```ts
  type UnionOfMixedTypes = "A" | 1;
  function run(sql: Sql, union: UnionOfMixedTypes) {
    // ❌ Invalid Query: Union types must be of the same type (found string, number)
    return sql`SELECT id FROM users WHERE name = ${union}`);
  }
  ```

  ## Improved support for overriden types

  Sometimes, we want to pass non-primitive types that are serializable (such as Date). Previously, this caused an error:

  ```ts
  function run(sql: Sql, date: Date) {
    // ❌ Invalid Query: the type "Date" is not supported
    return sql`SELECT id FROM users WHERE name = ${date}`);

    // ⚠️ A workaround was to stringify the date:
    return sql`SELECT id FROM users WHERE name = ${date.toString()}`);
  }
  ```

  At first, this was by design. Since SafeQL didn't know what should `date` be. Is it a date, timestamp, or timestamptz?

  Today, this is possible to do by configuring the [`overrides.types`](https://safeql.dev/api/index.html#connections-overrides-types-optional). SafeQL will check the type that is compared against, and use the correct type:

  ```json
  {
    "overrides": {
      "types": {
        "Date": "timestamptz"
      }
    }
  }
  ```

  This will allow the following query to be valid:

  ```ts
  function run(sql: Sql, date: Date) {
    return sql`SELECT id FROM users WHERE name = ${date}`);
    // ✅ Valid Query (The query will be evaulated as `SELECT id FROM users WHERE name = $1::timestamptz`)
  }
  ```

## 0.0.22

### Patch Changes

- ea64b55: fixed an issue when introspecting a nullable column that was evaluated as "any" caused a mismatch
- Updated dependencies [ea64b55]
  - @ts-safeql/generate@0.0.9

## 0.0.21

### Patch Changes

- 3517c62: improved the type comparison between actual and expected query results (e.g., `Pick<Entity, "id"> = { id: number }`)

## 0.0.20

### Patch Changes

- c431a4e: fix a bug where columns were non-nullable while they should've been due to right/full join expressions

  ![column nullability by joins](https://user-images.githubusercontent.com/10504365/196818229-c6b43fa3-8a48-4891-800b-0151c35077d8.gif)

- Updated dependencies [c431a4e]
  - @ts-safeql/generate@0.0.8

## 0.0.19

### Patch Changes

- a6b0301: Allow to watch for migrations dir for cache invalidation (can be turned off with `connection.watchMode: false`)
- Updated dependencies [a6b0301]
- Updated dependencies [a6b0301]
  - @ts-safeql/generate@0.0.7
  - @ts-safeql/shared@0.0.6
  - @ts-safeql/test-utils@0.0.6

## 0.0.18

### Patch Changes

- cdeb711: query that returns nothing shouldn't have a type annotation (previously fixed to `<null>`).

## 0.0.17

### Patch Changes

- 1d0f717: `databaseName` is now optional (when using migrations config). It will fallback to a default value `safeql_{project_name}_{migrations_dir_hash}` ([read more here](https://safeql.dev/api/index.html#connections-databasename-optional))
- 19cbe8d: lint only TypeScript files (ends with `.ts`, `.tsx`, `.mts`, `.mtsx`)

## 0.0.16

### Patch Changes

- b2af01a: (breaking change) `transform`: renamed `${type}` to `{type}`

## 0.0.15

### Patch Changes

- fbdfb61: Change autofix fromNullable generic (e.g. `Nullable<string>`) to type union format (e.g. string | null)
- 7bf6f6a: update packages postgres dependency to 3.3.0
- Updated dependencies [fbdfb61]
- Updated dependencies [7bf6f6a]
  - @ts-safeql/generate@0.0.6
  - @ts-safeql/shared@0.0.5
  - @ts-safeql/test-utils@0.0.5

## 0.0.14

### Patch Changes

- 1467215: when returning an array column, return an array type instead of identifer (e.g instead of `Array<type>` return `type[]`).
- Updated dependencies [1467215]
  - @ts-safeql/generate@0.0.5

## 0.0.13

### Patch Changes

- a49dbbf: fixed a bug that caused the plugin to crash when esbuild was not installed
- e374733: improve lint speed by up to 33%

## 0.0.12

### Patch Changes

- 3d3ca50: allow (column) field case transformation (e.g `"fieldTransform": "camel"` - `user_id` → `userId`)
- Updated dependencies [3d3ca50]
  - @ts-safeql/generate@0.0.4
  - @ts-safeql/shared@0.0.4
  - @ts-safeql/test-utils@0.0.4

## 0.0.11

### Patch Changes

- 69b874e: you can now override the default types (e.g. timestamp -> DateTime) by adding an `overrides` property to the config:

  ```ts
  // safeql.config.ts
  import { definedConfig } from "@ts-safeql/eslint-plugin";

  export default definedConfig({
    // ...
    overrides: {
      types: {
        timestamp: "DateTime",
      },
    },
  });
  ```

  or

  ```json
  // .eslintrc.json
  {
    // ...
    "connections": {
      // ...,
      "overrides": {
        "types": {
          "timestamp": "DateTime"
        }
      }
    }
  }
  ```

- Updated dependencies [69b874e]
  - @ts-safeql/generate@0.0.3
  - @ts-safeql/shared@0.0.3
  - @ts-safeql/test-utils@0.0.3

## 0.0.10

### Patch Changes

- 1a55018: allow to compare actual type against type reference (sql<TypeReference>)

## 0.0.9

### Patch Changes

- 853f943: fixed an issue where using a config file with invalid state kept a temporary config file

## 0.0.8

### Patch Changes

- c639958: - `connections` can now be a single connection object instead of an array of connections.

  - by setting `{"useConfigFile": true }`, the plugin will use the `safeql.config.ts` file to get the connection/s information:

  ```json
  // .eslintrc.json
  {
    // ...
    "rules": {
      "@ts-safeql/check-sql": ["error", { "useConfigFile": true }]
    }
  }
  ```

  ```typescript
  // safeql.config.ts
  import { defineConfig } from "@ts-safeql/eslint-plugin";

  export default defineConfig({
    connections: {
      // ...
    },
  });
  ```

  By moving the configuration into a `.ts` file, we get full auto-completion, which should help configure the connections and find errors.

  Please note that `safeql.config.ts` should be at the root of your project.

## 0.0.7

### Patch Changes

- 6b99b38: improve sql migrations detection by deeply lookup inside the specified migrationsDir

## 0.0.6

### Patch Changes

- 557d419: Improve type inference for non-table columns
- Updated dependencies [557d419]
  - @ts-safeql/generate@0.0.2
  - @ts-safeql/shared@0.0.2
  - @ts-safeql/test-utils@0.0.2

## 0.0.5

### Patch Changes

- 30c5b98: Tag-only types are now available using the "tagName" setting:

  For example (Postgres.js):

  ```json
  {
    "databaseUrl": "postgres://postgres:postgres@localhost:5432/safeql_postgresjs_demo",
    "tagName": "sql",
    "transform": "{type}[]"
  }
  ```

  ```typescript
  import { sql } from "postgres";

  const query = sql`SELECT id FROM users`;
                ^^^ // Error: Query is missing type annotation

  // After: ✅
  const query = sql<{ id: number; }[]>`SELECT id FROM users`;
  ```

## 0.0.4

### Patch Changes

- 597f863: type transformation is now possible.

  For example:

  ```json
  {
    // ...
    "connections": [
      {
        // ...
        "transform": "{type}[]"
      }
    ]
  }
  ```

  `{type}` will be replaced by the original type that was generated. In this case, we are transforming it into an array:

  ```ts
  // before transformation
  const rows = conn.query<{ id: number }>(conn.sql`SELECT id FROM users`)

  // after transformation
  const rows = conn.query<{ id: number }[]>(conn.sql`SELECT id FROM users`)
                                        ^^
  ```

  transform accepts the following pattern: `string | (string | [(from) string, (to) string])[]`.

  For example:

  - `"transform": "{type}[]"` (add `[]` to the end)
  - `"transform": ["{type}[]"]` (identical to the previous one)
  - `"transform": [["Nullable", "Maybe"]]` (replaces `Nullable` with `Maybe`)

## 0.0.3

### Patch Changes

- 52bfc3c: Support conditional expression syntax inside queries

## 0.0.2

### Patch Changes

- bababca: Support X.sql`` syntax

## 0.0.1

### Patch Changes

- initial release
- Updated dependencies
  - @ts-safeql/generate@0.0.1
  - @ts-safeql/shared@0.0.1
  - @ts-safeql/test-utils@0.0.1
