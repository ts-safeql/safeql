--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  nickname text,
  tags text[] NOT NULL
);

CREATE FUNCTION team_count() RETURNS bigint
  LANGUAGE sql STABLE AS $$ SELECT count(*) FROM team $$;

CREATE FUNCTION lower(team_id integer) RETURNS SETOF text
  LANGUAGE sql STABLE AS $$ SELECT name FROM team WHERE id <> team_id $$;

CREATE FUNCTION find_tags(member_id integer, OUT tags text[])
  LANGUAGE plpgsql IMMUTABLE AS $$ BEGIN IF member_id > 1 THEN tags := '{admin}'; END IF; END $$;

INSERT INTO member VALUES (1, 'Ann', NULL, '{}'), (2, 'Bob', 'Bobby', '{}'), (3, 'Cid', NULL, '{}');

--# when every function in ROWS FROM returns one value
--# then only upper() of the nullable column is nullable
SELECT m.id, n.a, n.b FROM member m, ROWS FROM (upper(m.first_name), upper(m.nickname)) AS n (a, b)
--> { id: number; a: string; b: string | null }

--# then the columns are found by the names of their functions
SELECT upper, coalesce FROM member m, ROWS FROM (upper(m.first_name), coalesce(m.nickname, 'none'))
--> { upper: string; coalesce: string }

--# then current_date and a user function are non-null too
SELECT * FROM ROWS FROM (current_date, team_count()) WITH ORDINALITY
--> { current_date: Date; team_count: string; ordinality: string }

--# then the left joined columns are nullable
SELECT t.id, n.a, n.b FROM member t LEFT JOIN ROWS FROM (upper('a'), upper('b')) AS n (a, b) ON t.id = 1
--> { id: number; a: string | null; b: string | null }

--# when one function in ROWS FROM returns a set
--# then the shorter one is padded with NULL, so both columns are nullable
SELECT n.a, n.b FROM member m, ROWS FROM (upper('a'), generate_series(2, m.id)) AS n (a, b)
--> { a: string | null; b: number | null }

--# then a user lower() that returns a set makes both columns nullable
SELECT n.a, n.b FROM ROWS FROM (upper('a'), lower(0)) AS n (a, b)
--> { a: string | null; b: string | null }

--# then a cast around generate_series() still pads the other column
SELECT n.a FROM ROWS FROM (upper('a'), CAST(generate_series(1, 2) AS integer)) AS n (a, b)
--> { a: string | null }

--# when a function in FROM has an OUT parameter named like an outer column
--# then the name reads the nullable parameter, not the outer column
SELECT f.tags FROM member m, LATERAL (SELECT tags FROM find_tags(m.id)) AS f
--> { tags: string[] | null }

--# then it reads the nullable parameter in ROWS FROM too
SELECT f.tags FROM member m, LATERAL (SELECT tags FROM ROWS FROM (find_tags(m.id), upper('a'))) AS f
--> { tags: string[] | null }

--# when one function in ROWS FROM returns a record
--# then every column is nullable
SELECT n.a, n.b, n.c
FROM member m, ROWS FROM (
  json_to_record(json_build_object('a', length(m.nickname), 'b', m.nickname)) AS (a integer, b text),
  upper('a')
) AS n (a, b, c)
--> { a: number | null; b: string | null; c: string | null }
--~ c is never null: upper('a') returns one non-null row next to the one record
