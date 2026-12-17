# @ts-safeql/parser

PostgreSQL's SQL parser in TypeScript. So far it reads SQL into tokens the way PostgreSQL 19 does, and finds
the `$1` placeholders in a query. It is private and will be bundled into the ESLint plugin.

```ts
import { findParameters } from "@ts-safeql/parser";

findParameters("select id from member where id = $1");
```

A query PostgreSQL's scanner rejects throws a `ParseError` with PostgreSQL's message and 1-based position, or
`null` for an error PostgreSQL gives no position.

## How it is built

`src/generated/` is generated from PostgreSQL's own files: the grammar (`gram.y`), the keyword list and the
node headers. The scanner is written by hand and follows `scan.l` and `parser.c`.

To regenerate, for example after moving to a new PostgreSQL release:

```sh
pnpm --filter @ts-safeql/parser generate
```

It downloads the files pinned in `generator/inputs.ts`, checks their checksums and runs Bison in a Docker
container. To move to a new release, change the tag and checksums there, regenerate, then fix what the tests
show.

## Tests

```sh
pnpm --filter @ts-safeql/parser test -- --run
```
