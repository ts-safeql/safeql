# Agent Guidelines

## Commands

```sh
pnpm build                          # build every package, dependencies first (turbo)
pnpm dev                            # stub every package for local development
pnpm test                           # run every test suite (turbo)
pnpm --filter <pkg> test -- --run   # run one package's tests
pnpm db:up                          # start the test databases (db:down stops them, db:reset empties them)
```

Build with `pnpm build`. It builds each package's dependencies first and produces every output format, which `pnpm --filter <pkg> build` skips.

## Databases

Tests use the Postgres servers in `compose.yaml`. `pnpm db:up` starts a test server on port 55432 and one server per supported version: PostgreSQL 16, 17 and 18 on ports 55416 to 55418.

Test suites connect through `SAFEQL_TEST_DATABASE_URL`, which defaults to the server on 55432. `TestDatabaseProvisioner` in `@ts-safeql/test-utils` creates a throwaway database there. The conformance suite reads `CONFORMANCE_DATABASE_URL` instead; see `packages/conformance/README.md`.

## References

- [Creating a New Package](.agents/docs/creating-package.md)
- [Authoring a Plugin](.agents/docs/authoring-plugin.md)
- [Coding Guidelines](.agents/docs/coding-guidelines.md)
