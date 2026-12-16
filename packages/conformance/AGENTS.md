# Conformance Guidelines

The format is in `README.md`. When you add or change cases:

- Put a group in `corpus/safeql/<area>/<behavior>.sql`. Reuse the tables of SafeQL's other tests (`member`, `team`, `all_types`, …) and `item`, `request`, `note` and `tag` for longer joins, and keep only the setup your cases use.
- Keep each `when` and `then` title under 80 characters. A `then` says the outcome in words; `corpus:verify` checks that a title saying "nullable" or "non-null" agrees with the type.
- After `-u`, review the diff: a wrong inference becomes the expectation. Reread the titles of changed cases, since `-u` rewrites types but not titles.
- Update the case count in `src/verify.ts` when you add or remove a case.
- When the gate lists a never-null column, add a setup row that makes PostgreSQL return the NULL. Setup rows stay in the empty state too, so check that the group's other NULLs still come back. Write an `is never null` reason only when PostgreSQL can't return one.
- When the gate lists an uncaught statement, add a setup row that returns a value the wrong type rejects, such as a non-null number for `widen-to-string`. Statements that return only NULLs or no rows stay uncaught.
- A bug goes in a GitHub issue, and its case lands together with the fix.

## The gate

Each statement is a test. It fails when:

- its inferred type differs from its expected line;
- PostgreSQL returns a value the type doesn't allow. The expected line is written by `-u` from what the
  engine inferred, so it can be wrong too. To catch that, the suite fills the tables with sample rows,
  runs every statement, and checks each value against the type, such as a `NULL` in a column typed non-null;
- a column is typed `unknown`.

After a run in which no group failed, was left out or lacked an extension, the gate compares counts per
server with `baseline.json` and fails if one went up. `neverNull` counts the columns typed `| null` that no
seeded run returned a NULL in and that have no `is never null` line. The gate lists those columns, so a seed
row can reach them.

It ratchets three `uncaught` counts the same way. They measure how well the seeded rows test the types. The
rows of each statement are also checked against three wrong types: `drop-null` makes the columns typed `| null`
that have no `is never null` line non-null, `widen-to-string` types numbers and booleans as strings, and
`drop-array` types `T[]` as `T`. A statement counts when it ran but none of its values broke the wrong type,
so its rows can't tell the wrong type from the right one. The gate lists these statements too.

It also compares the column each reference resolves to with the one in PostgreSQL's parse tree. It prints how
many references it could not compare: those the engine does not resolve, such as the ones in a MERGE, and
those the parse tree does not place.

It ratchets three counts against PostgreSQL's analysis, read with `debug_print_parse`.

- `builtinMismatches` checks the built-ins cited by non-null proofs, including JSON fields and array elements.
  It also checks aggregate, window and JSON function calls even when the result is nullable. It compares
  call kinds, known function IDs and the owning query level when the engine resolves it.
- `sourceMismatches` checks that a non-null column cites the table column PostgreSQL reads.
- `outerJoinMismatches` checks for non-null columns an outer join can null without a narrowing proof.
