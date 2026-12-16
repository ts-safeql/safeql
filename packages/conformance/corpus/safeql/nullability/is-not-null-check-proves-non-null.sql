--# setup

CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE member (
  first_name text NOT NULL,
  team_id integer,
  nickname text
);

CREATE TABLE test_nullability (
  nullable_col text
);

--# when an IS NULL or IS NOT NULL check guards a column
--# then a CASE that falls back when its guarded column is null is non-null
SELECT CASE WHEN m.nickname IS NOT NULL THEN m.nickname ELSE m.first_name END AS shown, CASE WHEN t.name IS NULL THEN 'none' ELSE t.name END AS team FROM member m LEFT JOIN team t ON t.id = m.team_id
--> { shown: string; team: string }

--# then a FILTER that drops nulls gives array_agg() string elements
SELECT array_agg(m.nickname) FILTER (WHERE m.nickname IS NOT NULL) AS nicknames FROM member m GROUP BY m.team_id
--> { nicknames: string[] | null }

--# then a pg_stat_activity column checked in WHERE is non-null
select psa.pid from pg_stat_activity psa where psa.pid IS NOT NULL
--> { pid: number }

--# then an optional column checked with IS NOT NULL in WHERE is non-null
SELECT nullable_col FROM test_nullability WHERE nullable_col IS NOT NULL
--> { nullable_col: string }

--# when IS NOT NULL is selected over a left joined VALUES list
--# then the IS NOT NULL result is a non-null boolean
SELECT a.id, t.metadata IS NOT NULL AS "exists" FROM UNNEST(ARRAY[1, 2]) AS a(id) LEFT JOIN (VALUES (1, 'foo'), (2, null)) AS t(id, metadata) ON t.id = a.id
--> { id: number; exists: boolean }
