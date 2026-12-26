--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TYPE money_pair AS (amount numeric, currency text);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  last_name text,
  nickname text,
  team_id integer,
  fee money_pair
);

CREATE TYPE tag AS ENUM ('none', 'known');

CREATE FUNCTION to_tag(p_name text) RETURNS tag
  LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN p_name IS NULL THEN 'none'::tag ELSE 'known'::tag END $$;

CREATE CAST (text AS tag) WITH FUNCTION to_tag(text);

INSERT INTO team VALUES (1, 'Core');
INSERT INTO member VALUES
  (1, 'Ada', NULL, NULL, 1, NULL),
  (2, 'Alan', 'Turing', 'al', NULL, ROW(5, 'EUR')),
  (3, 'Grace', NULL, 'gh', 7, ROW(5, NULL)),
  (4, 'Joan', 'Clarke', NULL, 1, ROW(NULL, NULL));

--# when WHERE refuses NULL without IS NOT NULL
--# then a column tested with NOT (IS NULL) is non-null
SELECT nickname FROM member WHERE NOT (nickname IS NULL)
--> { nickname: string }

--# then a column tested with IS DISTINCT FROM NULL is non-null
SELECT last_name, nickname FROM member WHERE last_name IS DISTINCT FROM NULL AND NULL IS DISTINCT FROM nickname
--> { last_name: string; nickname: string }

--# then a column tested with NOT (IS NOT DISTINCT FROM NULL) is non-null
SELECT nickname FROM member WHERE NOT (nickname IS NOT DISTINCT FROM NULL)
--> { nickname: string }

--# then each column of a negated OR is non-null
SELECT last_name, nickname FROM member WHERE NOT (last_name IS NULL OR nickname IS NULL)
--> { last_name: string; nickname: string }

--# then a left joined table whose key is tested has non-null columns
SELECT t.name FROM member m LEFT JOIN team t ON t.id = m.team_id WHERE NOT (t.id IS NULL)
--> { name: string }

--# then each column of a negated AND stays nullable
SELECT last_name, nickname FROM member WHERE NOT (last_name IS NULL AND nickname IS NULL)
--> { last_name: string | null; nickname: string | null }

--# then a column whose user cast gives NULL a value stays nullable
SELECT nickname FROM member WHERE nickname::tag IS DISTINCT FROM NULL
--> { nickname: string | null }

--# then ROLLUP still makes the column nullable
SELECT nickname, count(*) AS n FROM member WHERE NOT (nickname IS NULL) GROUP BY ROLLUP (nickname)
--> { nickname: string | null; n: string }

--# when a negated null test is outside WHERE
--# then an inner join's ON makes the column non-null
SELECT m.nickname FROM member m JOIN team t ON NOT (m.nickname IS NULL)
--> { nickname: string }

--# then a left join's ON leaves the kept table's column nullable
SELECT m.nickname FROM member m LEFT JOIN team t ON NOT (m.nickname IS NULL)
--> { nickname: string | null }

--# then HAVING makes the aggregate non-null
SELECT max(nickname) AS top FROM member GROUP BY team_id HAVING max(nickname) IS DISTINCT FROM NULL
--> { top: string }

--# then a FILTER gives array_agg() string elements
SELECT array_agg(nickname) FILTER (WHERE NOT (nickname IS NULL)) AS nicknames FROM member GROUP BY team_id
--> { nicknames: string[] | null }

--# then a CASE arm or ELSE reached only by a value is non-null
SELECT CASE WHEN NOT (nickname IS NULL) THEN nickname ELSE first_name END AS arm, CASE WHEN NOT (nickname IS NOT NULL) THEN first_name ELSE nickname END AS otherwise FROM member
--> { arm: string; otherwise: string }

--# then an AND or OR it guards is non-null
SELECT (NOT (nickname IS NULL) AND nickname <> '') AS named, (nickname IS DISTINCT FROM NULL AND nickname <> '') AS known, (nickname IS NOT DISTINCT FROM NULL OR nickname <> '') AS valid FROM member
--> { named: boolean; known: boolean; valid: boolean }

--# when the tested column has a composite type
--# then a column tested with NOT (IS NULL) is non-null
SELECT fee FROM member WHERE NOT (fee IS NULL)
--> { fee: string }

--# then a row with a NULL field fails both tests, so the column stays nullable
SELECT fee FROM member WHERE NOT (fee IS NOT NULL)
--> { fee: string | null }
