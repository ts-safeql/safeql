---
name: create-pr
description: Raise a SafeQL pull request - the fix, its title, description and changeset, and getting CodeRabbit and Greptile to sign off before merging. Use when opening a PR, updating one after review, or getting it ready to merge.
---

# Create a PR

A PR never contains sensitive information, in the code or in the description: no secrets, private code, schemas, names or personal details. For examples, use the tables the repo's tests already use.

## The change

- Fix the cause. A good design solves a complex issue with a simple solution; a great design avoids the issue in the first place. When a reviewer finds a bug, first ask whether another design would make it impossible.
- Follow the [coding guidelines](../../docs/coding-guidelines.md). A fix comes with a test that fails without it.
- Test only cases a user can hit. Full coverage is not the goal, and a test for input no caller sends is noise.
- Run `pnpm build`, the tests of every package you touched, `tsc` and ESLint.
- Add a changeset for any change users notice, written for them: what changes, in plain words. All public packages release together.

## Title and description

- Title: `type(scope): what changes`, such as `feat(eslint-plugin): show only what differs in incorrect type annotation errors`.
- Body: follow the [PR template](../../../.github/pull_request_template.md). `Closes #N`, then a few plain sentences on what was wrong and what changes. A short example says more than a list of files.
- End with "AI disclosure": the models that wrote or reviewed the change, and only checks that were really done. Leave the checkbox for the person who opens the PR.

## Reviews

CodeRabbit and Greptile review every PR. Merge only when both have reviewed the latest commit and left no open findings.

- CodeRabbit doesn't review new pushes by itself. Tick "Trigger review" in its PR comment to review the latest commit.
- CodeRabbit allows only a few reviews an hour, so push fixes in one batch per review round.
- Greptile reviews once, when the PR opens. Comment `@greptileai` to ask for another review.
- Check each finding against the code. Fix what is real, with a test; decline the rest.
- Reply only when the code can't speak for itself, such as when declining a finding. Write a few words as the author, and never thank or praise a bot. After a fix, resolve the thread.

## Merge

PRs are squash-merged, and the branch must be up to date with `main`. If `main` moved, update the branch and wait for the checks again.
