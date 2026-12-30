---
name: create-pr
description: Raise a SafeQL pull request - the fix, its title, description and changeset, and getting the automated reviews to sign off before merging. Use when opening a PR, updating one after review, or getting it ready to merge.
---

# Create a PR

A PR never contains sensitive information, in the code or in the description: no secrets, private code, schemas, names or personal details. For examples, use the tables the repo's tests already use.

## The change

- Fix the cause. A good design solves a complex issue with a simple solution; a great design avoids the issue in the first place. When a reviewer finds a bug, first ask whether another design would make it impossible.
- Follow the [coding guidelines](../../docs/coding-guidelines.md). A fix comes with a test that fails without it.
- Test only cases a user can hit. Full coverage is not the goal, and a test for input no caller sends is noise.
- Run `pnpm build`, the tests of every package you touched, `tsc` and ESLint.
- Add one changeset for any change users notice. All public packages release together.

## Changeset

The changeset becomes the release note, so write it for someone who uses SafeQL.

- Lead with what they gain, in their words: "is now an error in your editor, instead of a failure when the query runs".
- Show the main change with one short example. Put smaller changes in one closing sentence.
- Leave out how it works: no engine internals, no tests, no restating each rule.
- A bug fix is a `patch`, with a `fix(...)` title. That includes a new error for a query that fails when it runs, and a type that becomes exact. `minor` is for a new feature.

## Title and description

- Title: `type(scope): what changes`, such as `feat(eslint-plugin): show only what differs in incorrect type annotation errors`.
- Body: follow the [PR template](../../../.github/pull_request_template.md). `Closes #N`, then a few plain sentences on what was wrong and what changes. A short example says more than a list of files.
- If behavior changes, show under "Before / after" what a user sees for the same query or config without the change and with it, from a real run. Don't paste test output.
- End with "AI disclosure" in two short sentences at most: the models that wrote or reviewed the change, and what was really run. No test counts or lists of suites. Leave the checkbox for the person who opens the PR.

## Reviews

Greptile reviews every PR. The second review comes from diff-review when it runs on the PR, and from CodeRabbit when it doesn't, as on many contributor PRs. Merge only when both have reviewed the latest commit and left no open findings.

- Push fixes in one batch per review round, because each push starts new reviews and not every push gets one.
- CodeRabbit reviews each push. diff-review does too, up to ten times per PR, but it reviews a PR from a fork only once. After that, a maintainer asks for each new review with the button in its comment.
- Greptile reviews once, when the PR opens. Comment `@greptileai` to ask for another review.
- Check each finding against the code. Fix what is real, with a test; decline the rest.
- Reply only when the code can't speak for itself, such as when declining a finding. Write a few words as the author, and never thank or praise a bot. After a fix, resolve the thread.

## Merge

PRs are squash-merged, and the branch must be up to date with `main`. If `main` moved, update the branch and wait for the checks again.
