# Releasing

All public `@ts-safeql` packages are one fixed group in `.changeset/config.json`, so they share one version and are published together.

The Release workflow runs on every push to `main`:

1. `changesets/action` opens the Version Packages PR, or, once it is merged, publishes the new version to npm.
2. When no changesets are pending, `scripts/github-release.ts` then checks that every package in the group is on npm at that version. It tags each package (`@ts-safeql/<name>@<version>`) and creates one GitHub release, `v<version>`. Every tag points at the commit that set the version. The release notes merge the packages' changelog entries for that version. A `minor` changeset is listed under Features, a `patch` under Bug fixes and a `major` under Breaking changes.

The script changes nothing once a version is released, so running it again is safe. It still stops if a tag of that version points at another commit.

## When a release fails

- **Some packages did not reach npm.** No tags or release are created. Fix the cause, usually npm trusted publishing for that package, then re-run the failed workflow run. Re-running publishes only the missing packages.
- **The release step failed after publishing.** Re-run the workflow run, or push to `main`; the next run finishes it.
- **A tag points at another commit.** The script stops rather than moving a tag. Check the tag by hand, then re-run.

Test the script with `pnpm test:scripts`. It runs against a local Git repository with fake `gh` and `npm` commands.
