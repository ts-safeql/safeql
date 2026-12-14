# @ts-safeql/conformance

SafeQL's specification and the suite that checks the engine against it. It is private. The corpus is the
`.sql` files under `corpus/`: each holds a schema, the statements that run against it, and the result type
SafeQL must infer for each.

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

An expected error is written `--> !! <code>: <message>`. Types are written
on PostgreSQL 17; `--> [pg18] <type>` overrides one for another version.
