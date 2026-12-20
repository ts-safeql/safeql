--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  lead_id integer
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  last_name text,
  nickname text,
  team_id integer
);

CREATE FUNCTION maybe_label(p_label text, p_roll float8 DEFAULT random()) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN p_roll < 0.5 THEN p_label END $$;

CREATE SEQUENCE pick;

CREATE FUNCTION picked(p_value integer, p_unused integer) RETURNS integer
  LANGUAGE sql VOLATILE AS $$ SELECT CASE WHEN nextval('pick') % 3 <> 0 THEN p_value END $$;

CREATE OPERATOR ## (FUNCTION = picked, LEFTARG = integer, RIGHTARG = integer);

CREATE FUNCTION picked_name(p_name text) RETURNS boolean
  LANGUAGE sql VOLATILE AS $$ SELECT nextval('pick') % 3 <> 0 $$;

CREATE CAST (text AS boolean) WITH FUNCTION picked_name(text);

CREATE TYPE mood AS ENUM ('sad', 'calm');

CREATE FUNCTION picked_mood(p_name text) RETURNS mood
  LANGUAGE sql VOLATILE AS $$ SELECT CASE WHEN nextval('pick') % 2 = 1 THEN 'sad'::mood END $$;

CREATE CAST (text AS mood) WITH FUNCTION picked_mood(text) AS IMPLICIT;

CREATE FUNCTION mood_name(p_mood mood) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$ SELECT p_mood::text $$;

INSERT INTO team VALUES (1, 1);
INSERT INTO member VALUES (1, 'Ada', NULL, NULL, 1), (2, 'Alan', 'Turing', 'al', NULL), (3, 'Grace', NULL, 'gh', 7), (4, 'Joan', 'Turing', NULL, 1);

--# when WHERE refuses NULL for an expression
--# then a function call it compares is non-null
SELECT lower(last_name) AS last FROM member WHERE lower(last_name) = 'turing'
--> { last: string }

--# then a COALESCE it tests is non-null
SELECT coalesce(nickname, last_name) AS shown FROM member WHERE coalesce(nickname, last_name) IS NOT NULL
--> { shown: string }

--# then an arithmetic expression it compares is non-null
SELECT team_id + 1 AS next_team FROM member WHERE team_id + 1 > 1
--> { next_team: number }

--# then a column read with IN (subquery) is non-null
SELECT team_id FROM member WHERE team_id IN (SELECT id FROM team)
--> { team_id: number }

--# then each field of a row = is non-null
SELECT last_name, nickname FROM member WHERE (last_name, nickname) = ('Turing', 'al')
--> { last_name: string; nickname: string }

--# then a field of a nested row stays nullable
SELECT first_name, nickname FROM member WHERE (first_name, ROW(nickname)) = ('Ada', ROW(NULL::text))
--> { first_name: string; nickname: string | null }

--# when WHERE has OR
--# then what every branch refuses NULL for is non-null
SELECT last_name FROM member WHERE last_name = 'Turing' OR lower(last_name) = 'lovelace'
--> { last_name: string }

--# then what only one branch refuses NULL for stays nullable
SELECT last_name, nickname FROM member WHERE last_name = 'Turing' OR nickname = 'gh'
--> { last_name: string | null; nickname: string | null }

--# when HAVING refuses NULL for an expression
--# then the grouped expression is non-null
SELECT lower(max(last_name)) AS last FROM member GROUP BY team_id HAVING lower(max(last_name)) <> ''
--> { last: string }

--# when the tested call can give another value each time
--# then a volatile call stays nullable
SELECT nullif(floor(random() * 2), 0) AS pick FROM member WHERE nullif(floor(random() * 2), 0) IS NOT NULL
--> { pick: number | null }

--# then a call that fills in a volatile default stays nullable
SELECT maybe_label(first_name) AS label FROM member WHERE maybe_label(first_name) IS NOT NULL
--> { label: string | null }

--# then a repeated aggregate with a volatile FILTER stays nullable
SELECT array_agg(id) FILTER (WHERE nextval('pick') % 3 <> 0) AS ids FROM member GROUP BY id HAVING array_agg(id) FILTER (WHERE nextval('pick') % 3 <> 0) IS NOT NULL
--> { ids: number[] | null }

--# then a repeated aggregate over a volatile operator stays nullable
SELECT max(id ## 0) AS top FROM member GROUP BY id HAVING max(id ## 0) IS NOT NULL
--> { top: number | null }

--# then a repeated aggregate over a volatile cast stays nullable
SELECT array_agg(id) FILTER (WHERE first_name::boolean) AS ids FROM member GROUP BY id HAVING array_agg(id) FILTER (WHERE first_name::boolean) IS NOT NULL
--> { ids: number[] | null }

--# then a call that casts its argument through a volatile cast stays nullable
SELECT mood_name(first_name) AS name FROM member WHERE mood_name(first_name) IS NOT NULL
--> { name: string | null }
