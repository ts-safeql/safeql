# Agent Guidelines

## Common Commands

```sh
pnpm build          # production build (via turbo)
pnpm dev            # stub all packages for local dev
pnpm test           # run all tests (via turbo)
pnpm --filter <pkg> test -- --run   # single package tests
```

## Gotchas

- Never run `pnpm --filter <pkg> build`. Instead, always use `pnpm build` (which handles dependency ordering and output formats correctly).
- For local dev, use `pnpm dev` (stubs via `unbuild --stub`, bypasses rollup entirely).
- A local PostgreSQL instance is expected at `postgres://postgres:postgres@localhost:5432/postgres`.

## Databases

Tests use the Postgres servers in `compose.yaml`. `pnpm db:up` starts a test server on port 55432 and one server per supported version: PostgreSQL 16, 17 and 18 on ports 55416 to 55418.

Test suites connect through `SAFEQL_TEST_DATABASE_URL`, which defaults to the server on 55432. `TestDatabaseProvisioner` in `@ts-safeql/test-utils` creates a throwaway database there.

## References
 - [Creating a New Package](.agents/docs/creating-package.md)
 - [Authoring a Plugin](.agents/docs/authoring-plugin.md)
 - [Coding Guidelines](.agents/docs/coding-guidelines.md)
