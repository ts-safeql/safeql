--# setup
CREATE TYPE mood AS ENUM ('up', 'down');

CREATE TYPE access AS ENUM ('open', 'closed');

CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  lead_id integer
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  last_name text,
  nickname text,
  team_id integer,
  active boolean,
  joined_at timestamptz,
  mood mood,
  access access
);

CREATE FUNCTION is_same(p_left text, p_right text) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$ SELECT p_left IS NOT NULL AND p_left = p_right $$;

CREATE OPERATOR === (FUNCTION = is_same, LEFTARG = text, RIGHTARG = text);

CREATE FUNCTION is_up(p_mood mood) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$ SELECT coalesce(p_mood::text, '') = 'up' $$;

CREATE CAST (mood AS boolean) WITH FUNCTION is_up(mood) AS IMPLICIT;

CREATE FUNCTION is_open(p_access access) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$ SELECT coalesce(p_access::text, 'open') = 'open' $$;

CREATE CAST (access AS boolean) WITH FUNCTION is_open(access) AS IMPLICIT;

INSERT INTO team VALUES (1, 'Core', 1), (2, 'Data', NULL);
INSERT INTO member VALUES
  (1, 'Ada', NULL, NULL, 1, NULL, NULL, NULL, NULL),
  (2, 'Alan', 'Turing', 'al', NULL, false, 'infinity', 'down', 'open'),
  (3, 'Grace', NULL, 'gh', 2, true, '2026-01-02', 'up', 'closed'),
  (4, 'Joan', 'Clarke', NULL, 1, false, NULL, NULL, NULL),
  (5, 'Edsger', 'Dijkstra', 'ed', 1, false, NULL, 'down', 'open');

--# when WHERE negates a comparison
--# then the compared column is non-null
SELECT nickname FROM member WHERE NOT (nickname = 'al')
--> { nickname: string }

--# then a column matched with LIKE, ILIKE or a regex is non-null
SELECT nickname, last_name, team_id FROM member WHERE NOT (nickname LIKE 'a%') AND NOT (last_name ILIKE 't%') AND NOT (team_id::text ~ '^2')
--> { nickname: string; last_name: string; team_id: number }

--# then a column passed to a strict function is non-null
SELECT joined_at FROM member WHERE NOT isfinite(joined_at)
--> { joined_at: Date }

--# then a boolean column is non-null
SELECT active FROM member WHERE NOT active
--> { active: boolean }

--# then a column compared with an IN list is non-null
SELECT nickname, team_id FROM member WHERE NOT (nickname IN ('al', 'bo')) AND NOT (team_id NOT IN (1, 3))
--> { nickname: string; team_id: number }

--# then a column compared with <> ALL of an array is non-null
SELECT nickname FROM member WHERE NOT (nickname <> ALL (ARRAY['al', 'gh']))
--> { nickname: string }

--# then a double NOT gives a non-null column
SELECT nickname FROM member WHERE NOT (NOT (nickname = 'al'))
--> { nickname: string }

--# then a left joined table has non-null columns
SELECT t.name FROM member m LEFT JOIN team t ON t.id = m.team_id WHERE NOT (t.name = 'Core')
--> { name: string }

--# when WHERE negates AND or OR
--# then each column of a negated OR is non-null
SELECT last_name, nickname FROM member WHERE NOT (last_name = 'Turing' OR nickname = 'gh')
--> { last_name: string; nickname: string }

--# then a column on one side of a negated AND stays nullable
SELECT last_name, nickname FROM member WHERE NOT (last_name = 'Turing' AND nickname = 'al')
--> { last_name: string | null; nickname: string | null }

--# then a column on both sides of a negated AND is non-null
SELECT nickname FROM member WHERE NOT (nickname = 'al' AND lower(nickname) = 'gh')
--> { nickname: string }

--# when WHERE negates BETWEEN
--# then the tested column is non-null
SELECT team_id FROM member WHERE NOT (team_id BETWEEN 2 AND 5)
--> { team_id: number }

--# then a bound stays nullable, as the other bound alone can decide the test
SELECT lead_id FROM team WHERE NOT (5 BETWEEN lead_id AND 3)
--> { lead_id: number | null }

--# then the bounds of BETWEEN SYMMETRIC and a negated NOT BETWEEN are non-null
SELECT t.lead_id, m.team_id FROM team t, member m WHERE NOT (5 BETWEEN SYMMETRIC t.lead_id AND 3) AND NOT (1 NOT BETWEEN m.team_id AND 3)
--> { lead_id: number; team_id: number }

--# when a NULL can still pass the negated test
--# then a column compared with = ANY of an array stays nullable
SELECT nickname FROM member WHERE NOT (nickname = ANY ('{}'::text[]))
--> { nickname: string | null }

--# then a column compared with IN or NOT IN of a subquery stays nullable
SELECT m.nickname, m.team_id FROM member m WHERE m.team_id NOT IN (SELECT id FROM team WHERE id > 5) AND NOT (m.nickname IN (SELECT name FROM team WHERE id > 5))
--> { nickname: string | null; team_id: number | null }

--# then each field of a row = stays nullable
SELECT last_name, nickname FROM member WHERE NOT ((last_name, nickname) = ('Turing', 'al'))
--> { last_name: string | null; nickname: string | null }

--# then a column inside COALESCE or CASE stays nullable
SELECT nickname, last_name FROM member WHERE NOT (coalesce(nickname, '') = 'al') AND NOT (CASE WHEN last_name = 'Turing' THEN 1 ELSE 2 END = 1)
--> { nickname: string | null; last_name: string | null }

--# then a column passed to a user function or operator stays nullable
SELECT nickname, last_name FROM member WHERE NOT is_same(nickname, 'al') AND NOT (last_name === 'Turing')
--> { nickname: string | null; last_name: string | null }

--# then a column a user cast turns into a boolean stays nullable
SELECT mood FROM member WHERE NOT mood
--> { mood: 'up' | 'down' | null }

--# then a column cast that way stays nullable without the NOT
SELECT access FROM member WHERE access
--> { access: 'open' | 'closed' | null }

--# then a column cast that way stays nullable under a double NOT
SELECT access FROM member WHERE NOT (NOT access)
--> { access: 'open' | 'closed' | null }

--# when a negated comparison is outside WHERE
--# then an inner join's ON makes the column non-null
SELECT m.nickname FROM member m JOIN team t ON NOT (m.nickname = t.name)
--> { nickname: string }

--# then a left join's ON leaves the kept table's column nullable
SELECT m.nickname FROM member m LEFT JOIN team t ON NOT (m.nickname = t.name)
--> { nickname: string | null }

--# then HAVING makes the aggregate non-null
SELECT max(nickname) AS top FROM member GROUP BY team_id HAVING NOT (max(nickname) = 'al')
--> { top: string }

--# then a FILTER gives array_agg() string elements
SELECT array_agg(nickname) FILTER (WHERE NOT (nickname = 'al')) AS nicknames FROM member GROUP BY team_id
--> { nicknames: string[] | null }

--# then an EXISTS subquery makes the outer column non-null
SELECT m.team_id FROM member m WHERE EXISTS (SELECT 1 FROM team t WHERE NOT (t.id = m.team_id))
--> { team_id: number }

--# then a CASE arm is non-null
SELECT CASE WHEN NOT (nickname = 'al') THEN nickname ELSE first_name END AS shown FROM member
--> { shown: string }

--# then the ELSE is nullable, as a NULL column reaches it too
SELECT CASE WHEN NOT (nickname = 'al') THEN first_name ELSE nickname END AS shown FROM member
--> { shown: string | null }
