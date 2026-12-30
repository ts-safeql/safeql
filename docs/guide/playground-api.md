---
layout: doc
---

# Playground API

The [playground](https://play.safeql.dev) checks SQL in a browser. The same check is available over
HTTP, so a script or an agent can send a schema and a file and read back the problems and the fixed
code.

## Check a file

```bash
curl https://play.safeql.dev/check \
  --data-urlencode schema@schema.sql \
  --data-urlencode code@query.ts
```

- `schema`: the SQL that creates the tables.
- `code`: one TypeScript file with its queries.

The answer is plain text: the problems with their line numbers, the correct types, and the code with
its type annotations fixed.

```
1 problem

Line 1 (fixed below): Type annotation doesn't match the query (- annotation, + query):

  {
-   name: string;
+   name: string | null;
  }

Correct types

Line 2: { id: number }

Fixed code

sql<{ name: string | null }>`SELECT name FROM person`;
sql<{ id: number }>`SELECT id FROM person`;

Open in the playground: https://play.safeql.dev/#…
```

## JSON

Send `Accept: application/json` for a structured answer, or post the request as JSON too:

```bash
curl https://play.safeql.dev/check \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  -d '{ "schema": "CREATE TABLE person (id int NOT NULL, name text)", "code": "sql`SELECT name FROM person`" }'
```

```json
{
  "problems": [{ "file": "code", "line": 1, "message": "…", "isFixed": true }],
  "types": [],
  "fixedCode": "sql<{ name: string | null }>`SELECT name FROM person`;",
  "note": null,
  "link": "https://play.safeql.dev/#…"
}
```

## Good to know

- Queries are checked in an `sql` tag, and in [Postgres.js](/compatibility/postgres.js.html),
  [Kysely](/compatibility/kysely), [slonik](/compatibility/slonik) and
  [TypeORM](/compatibility/typeorm) when the code imports them. TypeORM's query builder is only
  checked in the playground, because that runs your code.
- Each request is checked on its own, in an empty PostgreSQL database.
- A check can take five seconds, and the schema and code can have 1,000,000 characters together.
- A short guide for agents is served at [`/llms.txt`](https://play.safeql.dev/llms.txt).

To check a whole project on every edit, with your own schema and no size limit, use the
[ESLint plugin](/guide/getting-started) instead. It keeps your schema on your machine.
