# Parser Guidelines

How the parser is built is in `README.md`. Generated files in `src/generated/` are never edited by hand: CI
regenerates them and fails on any difference.

## Moving to a new PostgreSQL release

1. In `generator/inputs.ts`, set `POSTGRES_TAG` to the new tag, such as `REL_20_0`.
2. Run `pnpm --filter @ts-safeql/parser generate`. It stops and lists every file in `PORTED_SOURCES` that
   changed, with its new checksum and the parser file that follows it.
3. For each listed file, read the upstream diff between the two tags and bring each change the parser
   reaches into the file named. Then set the new checksum.
4. Generate again. It stops at the first file in `GRAMMAR`, `KEYWORD_LIST` or `HEADERS` whose checksum
   changed. Set the new checksum and repeat until it finishes. For `gram.y`, also bring changes to the helper
   functions at its end into `src/grammar.ts`.
5. When an edit in `LIBPG_QUERY_TREE_SHAPE` no longer finds its text, check whether libpg_query's trees still
   need it, and update or remove it.
6. Run `pnpm --filter @ts-safeql/parser typecheck`. A name `src/generated/actions.ts` can't find comes from a
   header or helper the new grammar uses: add the header to `HEADERS`, or port the helper.
7. Keep `BISON_IMAGE` and `BISON_PACKAGE` unless the new release needs a newer Bison. A new Bison version
   means reviewing `src/driver.ts` against Bison's `yacc.c` skeleton.
8. Update libpg-query. In `test/libpg-query.spec.ts`, set `REGRESSION_TAG` to the newest release it supports,
   and set `NEWER_THAN_LIBPG_QUERY` to the first major version it doesn't. Run the tests and list each tree the
   new release builds differently in `test/differences.ts` with its reason.
9. Replace the old major version in the header comments of `src/`, in `README.md` and in the tests.
