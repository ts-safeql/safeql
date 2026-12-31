export function createGuide(origin: string): string {
  return `# SafeQL playground API

SafeQL checks the SQL in TypeScript code against a PostgreSQL schema. It finds SQL that fails and
result types that don't match the query, and returns the code with the types fixed.

## Check a file

curl ${origin}/check \\
  --data-urlencode schema@schema.sql \\
  --data-urlencode code@query.ts

- schema: the SQL that creates the tables.
- code: one TypeScript file, with its queries in an \`sql\` tag, such as:
  sql<{ id: number; name: string }>\`SELECT id, name FROM person\`

The answer is plain text. For JSON, add the header "Accept: application/json". The request can be
JSON too: {"schema": "…", "code": "…"} with "Content-Type: application/json".

## Good to know

- Each request is checked on its own, in an empty PostgreSQL 19 database.
- A check can take 5 seconds and have 100 queries. The schema and the code can have 200,000
  characters together.
- To check a whole project on every change, use the ESLint plugin: https://safeql.dev`;
}
