# Contributing to SafeQL

## Start with an issue

A clear issue helps more than a PR. Writing code is fast now, and reviewing it is the slow part. Please open a PR only for an issue labelled [`help wanted`](https://github.com/ts-safeql/safeql/issues?q=is%3Aissue+state%3Aopen+label%3A%22help+wanted%22). Other PRs are closed automatically.

## Start with a failing test

If your change affects behavior, write the test first, and watch it fail for the reason in the issue. Then write the smallest change that makes it pass.

- **Show before and after.** In the PR, show what SafeQL did before your change and what it does now, for the same query. A PR whose new tests pass without the change is closed.
- **Test what a user can hit.** One case that shows the bug is better than ten that repeat it. Coverage isn't a goal.
- **Leave out code no test needs.** If you can remove some of the new code and every test still passes, remove it or add the case that needs it.

For a wrong result type, the test is usually a case in the [conformance corpus](packages/conformance/README.md).

## Using AI

You may use AI for issues and PRs. You are responsible for what you submit:

- **Review it yourself.** Read every line, run it, and be ready to explain it. PRs that only AI has written and reviewed aren't accepted.
- **Say which AI you used.** Fill in "AI disclosure" in the PR: the models that wrote or reviewed it, and what you checked yourself.
- **Follow the [coding guidelines](.agents/docs/coding-guidelines.md).**
- **Keep the description short.** Say what is wrong and what changes, in plain words, for a busy reader.

Maintainers use AI too, and are responsible for what they merge.

Issues and PRs that don't follow this are closed. You're welcome to fix yours and ask to have it reopened.
