# @ts-safeql/engine

Works out the TypeScript type of a PostgreSQL query's result. It is private: `@ts-safeql/eslint-plugin` and the conformance suite use it.

## How it works

1. The ESLint rule finds the queries in a file.
2. A worker runs them as one batch per file (`src/batch.ts`).
3. For each query, the core (`src/core/engine.ts`) parses the SQL and asks for the facts it is missing, such as the type of a column or an expression.
4. The host (`src/host/host.ts`) gets those facts from PostgreSQL and hands them back, until the core has all it needs.
5. The result type is rendered as TypeScript and compared with the query's annotation (`src/render/`).

## Tests

Start PostgreSQL with `pnpm db:up` from the repository root, then run `pnpm --filter @ts-safeql/engine test`.
