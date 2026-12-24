# @ts-safeql/conformance

SafeQL's specification and the suite that checks the engine against it. It is private. The corpus is the
`.sql` files under `corpus/`: each holds a schema, the statements that run against it, and the result type
SafeQL must infer for each. The suite runs the engine over every statement on a real PostgreSQL server.

## The corpus

Each file is one group:

```sql
--# setup
create table member (id int primary key, nickname text);

--# when a column has no not-null constraint
--# then the column is nullable
select nickname from member
--> { nickname: string | null }
```

`--# min_version <number>` and `--# max_version <number>` at the top of a file limit the group to those server
versions, compared with `server_version_num`. The `json-schema-checks` groups need the pg_jsonschema extension,
which `compose.yaml` installs on PostgreSQL 16 to 18. It has no release for PostgreSQL 19 yet, so they stop at 18.

An expected error is written `--> !! <code>: <message>`. Types are written
on PostgreSQL 17; `--> [pg18] <type>` overrides one from PostgreSQL 18 on,
and `--> [pg16] <type>` one for PostgreSQL 16.

`corpus/safeql/decisions/` holds the cases where SafeQL deliberately infers something looser than
PostgreSQL allows. Each starts with a title line, and adds its reason only where the cases don't make it clear.

A `--~` line says why the soundness check couldn't run a statement, so its values went unchecked:
`--~ runtime error: <PostgreSQL's error>` for a statement PostgreSQL accepts but fails when it runs it, such as
an INSERT that breaks a foreign key, or `--~ not run: <reason>`. SafeQL still reports only the type above it.
`--~ [pg18] runs` says the statement runs from that version on. A case that expects an error has no `--~` line.
`-u` writes these lines too.

`--~ <column> is never null: <reason>` says why the column's `| null` can't be tested by a real NULL, such as
a strict function of a not-null column. It's written by hand.

## Tests

Each statement is a test. It fails when its inferred type differs from the expected line, when a column is
typed `unknown`, or when the soundness check finds a value the type doesn't allow: the suite fills the tables
with sample rows and runs every statement. After a full run, a gate compares
a few counts with `baseline.json` and fails if one went up. `AGENTS.md` explains each count.

```sh
pnpm db:up
pnpm build
export CONFORMANCE_DATABASE_URL=postgres://postgres:postgres@localhost:55417/postgres
pnpm corpus:verify                                  # check the corpus files
pnpm --filter @ts-safeql/conformance conformance    # run the suite and the gate
```

Vitest's options work after the command. `-t safeql/joins` runs only the matching groups and skips the
gate. `-u` writes the inferred types into the corpus, on PG17 only.

The `conformance:update-baseline` script runs the full suite and lowers `baseline.json` to what it measured.

The suite refuses port 5432 outside CI.
