# @ts-safeql/parser

PostgreSQL's SQL parser in TypeScript. So far it reads SQL into tokens the way PostgreSQL 19 does, and finds
the `$1` placeholders in a query. It is private and will be bundled into the ESLint plugin.

```ts
import { findParameters } from "@ts-safeql/parser";

findParameters("select id from member where id = $1");
```

A query PostgreSQL's scanner rejects throws a `ParseError` with PostgreSQL's message and 1-based position, or
`null` for an error PostgreSQL gives no position.

`src/generated/` is generated from PostgreSQL's own files. The scanner is written by hand and follows
`scan.l` and `parser.c`.

## Tests

```sh
pnpm --filter @ts-safeql/parser test -- --run
```
