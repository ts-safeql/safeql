# @ts-safeql/parser

PostgreSQL's SQL parser in TypeScript. It reads SQL the way PostgreSQL 19 does and returns the same syntax
trees as libpg_query's JSON output, so the engine can read them without native code or WebAssembly. It is
private and bundled into the ESLint plugin.

```ts
import { parse, ParseError } from "@ts-safeql/parser";

parse("select id from member").stmts;
```

A query PostgreSQL rejects throws a `ParseError` with PostgreSQL's message and 1-based position, or
`null` for an error PostgreSQL gives no position.

## How it is built

`src/generated/` is generated from PostgreSQL's own files: the grammar (`gram.y`), the keyword list and the
node headers. The scanner, the parse loop and the helpers the grammar calls are written by hand and follow
`scan.l`, `parser.c` and `makefuncs.c`.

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

`test/libpg-query.spec.ts` parses the conformance corpus and PostgreSQL 18's regression statements with both
this parser and libpg-query and compares the results. The first run downloads the regression files. Where
PostgreSQL 19 builds a different tree than 18, `test/differences.ts` lists the difference and its reason.
