# Coding Guidelines

Code is simple, consistent, conventional and written in plain terms, so people read less and agents behave predictably.

- Simple: the fewest moving parts that do the job. No interface in front of a single class, no stand-in objects, no layer that only passes calls through.
- Consistent: one way to do each thing. A new file looks like its neighbours.
- Conventional: use the ordinary pattern for the language and library before inventing one.
- Plain terms: name things with common words a newcomer understands, not jargon.

No comments. Code explains what it does; tests explain why it exists.

If a comment explains what code does, the code isn't clear enough. Rename, extract a well-named helper, or restructure instead. A comment like `// Check if the user is valid` above `if (isValidUser(u))` is noise.

If a comment explains why code exists, write a test that fails without that code. The test name carries the rationale.

If a file needs section dividers (e.g., `// ---- Helpers ----`), it needs to be split into separate files.

Exceptions:

- `// ARRANGE`, `// ACT`, `// ASSERT` in tests.
- Lint and compiler directives (`eslint-disable`, `@ts-expect-error`, …).
- JSDoc on public API (exported options, config, and plugin types users interact with). Keep it timeless: describe the API as it is, never relative to a change or its previous state ("now…", "no longer…", "simplified to…").

Avoid using `any`, `as unknown as`, or any unsafe casts. Use type inference and type guards instead.

## Tests

Test through a package's public entry, the rule tester, a plugin's `PluginTestDriver` or the conformance corpus, with or without Postgres. Write a unit test against a module's internals only when the black-box version would need so many cases that the run gets much slower. Every test file is `*.spec.ts`.

Black-box specs live in the package's `test/` folder, named for their topic.
Unit specs sit next to the module they import, as `<module>.spec.ts`.

Every test reads the same way: `describe(<subject>)`, `it("should …")`, ARRANGE/ACT/ASSERT, and `dedent` for multi-line strings.
