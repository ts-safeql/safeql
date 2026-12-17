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
--# then constant subqueries give a number, a text literal and a nullable number
select (select 1) as one, (select 'x') as x, (select null::int) as nothing
--> { one: number; x: 'x'; nothing: number | null }

--# then a text literal read from a table keeps its value and is nullable
SELECT (SELECT 'found' FROM member WHERE id = 1) AS status
--> { status: 'found' | null }

--# then a CASE of text literals keeps every value through a WITH query
WITH labelled AS (
  SELECT (SELECT CASE WHEN nickname IS NULL THEN 'plain' ELSE 'named' END FROM member WHERE id = 1) AS kind
)
SELECT kind FROM labelled
--> { kind: 'plain' | 'named' | null }

--# then a UNION of text literals keeps both values
SELECT (SELECT 'a' UNION SELECT 'b' ORDER BY 1 LIMIT 1) AS letter
--> { letter: 'a' | 'b' | null }
--~ letter is never null: the UNION always has two rows

--# then an array of text literals keeps its values, also inside unnest()
SELECT (SELECT ARRAY['a', 'b']) AS letters, unnest((SELECT ARRAY['a', 'b'])) AS letter
--> { letters: ('a' | 'b')[]; letter: 'a' | 'b' }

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
