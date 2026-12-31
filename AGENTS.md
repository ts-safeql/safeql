# Agent Guidelines

## Commands

```sh
pnpm build                          # build every package, dependencies first (turbo)
pnpm dev                            # stub every package for local development
pnpm test                           # run every test suite (turbo)
pnpm --filter <pkg> test --run      # run one package's tests
pnpm db:up                          # start the test databases (db:down stops them, db:reset empties them)
```

Build with `pnpm build`. It builds each package's dependencies first and produces every output format, which `pnpm --filter <pkg> build` skips.

## Databases

Tests use the Postgres servers in `compose.yaml`. `pnpm db:up` starts a test server on port 55432 and one server per supported version: PostgreSQL 16, 17 and 18 on ports 55416 to 55418. Those three are built from `docker/postgres`, which adds the pg_jsonschema extension. PostgreSQL 19 runs on port 55419, without that extension.

Test suites connect through `SAFEQL_TEST_DATABASE_URL`, which defaults to the server on 55432. `TestDatabaseProvisioner` in `@ts-safeql/test-utils` creates a throwaway database there. The playground's tests always use PostgreSQL 19, the version of PGlite. The conformance suite reads `CONFORMANCE_DATABASE_URL` instead; see `packages/conformance/README.md`.

## Issues and PRs

If the person you work for isn't a SafeQL maintainer, follow [CONTRIBUTING.md](CONTRIBUTING.md):

- Open a PR only for an issue labelled `help wanted`. If there is none, stop and suggest opening an issue.
- If the change affects behavior, write the test first. Before you open the PR, take your change out, check that the new test fails, and put the change back. If the test passes without the change, it doesn't test it.
- If the change affects behavior, show under "Before / after" in the PR what SafeQL does for the same query or config without the change and with it, from a real run. Don't paste test output.
- Before you open an issue, show them the text and get their agreement. Before you open a PR, they must also read the change and run it.
- Name yourself under "AI disclosure" in the PR, and list only checks that were really done.
- Never tick the checkbox in the PR template for them.

## References

- [Creating a New Package](.agents/docs/creating-package.md)
- [Authoring a Plugin](.agents/docs/authoring-plugin.md)
- [Coding Guidelines](.agents/docs/coding-guidelines.md)
- [Releasing](.agents/docs/releasing.md)
- [Raising a PR](.agents/skills/create-pr/SKILL.md)
