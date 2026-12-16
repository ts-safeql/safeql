# @ts-safeql/test-utils

Test helpers for the SafeQL packages: throwaway PostgreSQL databases, a rule tester for plugins, and a check of each package's published entries. It is private and has no tests of its own.

## Tests

The databases are created on `SAFEQL_TEST_DATABASE_URL`, or on the server `pnpm db:up` starts at `localhost:55432`.
