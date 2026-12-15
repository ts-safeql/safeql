--# setup
CREATE TABLE member (
  id INTEGER PRIMARY KEY,
  nickname TEXT
);

CREATE TABLE team (
  id BIGINT PRIMARY KEY,
  name TEXT NOT NULL
);

--# when a scalar subquery returns a single value
--# then constant subqueries give a number, a string and a nullable number
select (select 1) as one, (select 'x') as x, (select null::int) as nothing
--> { one: number; x: string; nothing: number | null }

--# then a primary key column read with LIMIT 1 is nullable
SELECT (SELECT id FROM member LIMIT 1) AS id
--> { id: number | null }

--# then a nullable column with LIMIT 1 is nullable
SELECT (SELECT nickname FROM member LIMIT 1) AS nickname
--> { nickname: string | null }

--# then a column read with LIMIT 1 behind a WHERE filter is nullable
SELECT (SELECT nickname FROM member WHERE nickname IS NOT NULL LIMIT 1) AS nickname
--> { nickname: string | null }

--# then a read of a WITH query with LIMIT 1 is nullable
WITH existing AS (
  SELECT name FROM team LIMIT 1
)
SELECT (SELECT name FROM existing) AS team_name
--> { team_name: string | null }

--# when a scalar subquery filters with WHERE false
--# then a constant with WHERE false is nullable
SELECT (SELECT 1 WHERE false) AS n
--> { n: number | null }
