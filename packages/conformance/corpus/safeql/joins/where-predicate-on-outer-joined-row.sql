--# setup
CREATE TYPE request_state AS ENUM ('cart', 'placed', 'shipped', 'cancelled');

CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  motto text
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  email text NOT NULL UNIQUE,
  first_name text NOT NULL,
  last_name text NOT NULL,
  team_id integer,
  manager_id integer REFERENCES member (id)
);

CREATE TABLE request (
  id integer PRIMARY KEY,
  member_id integer NOT NULL REFERENCES member (id),
  state request_state NOT NULL,
  note text
);

CREATE TABLE request_change (
  request_id integer NOT NULL REFERENCES request (id)
);

INSERT INTO team VALUES (-1, 'x', 'abc');
INSERT INTO member VALUES (-1, 'a@b.c', 'a', 'b', NULL, NULL);
INSERT INTO member VALUES (-2, 'b@b.c', 'b', 'c', -1, NULL);
INSERT INTO member VALUES (1, 'c@b.c', 'c', 'd', NULL, NULL);

--# when a WHERE clause tests the right side of a LEFT JOIN
--# then an OR across both sides gives a nullable note
WITH x AS (SELECT id, email FROM member)
SELECT o.note
FROM x
LEFT JOIN request o ON o.member_id = x.id
WHERE o.note = 'gift' OR x.email = 'a@b.c'
--> { note: string | null }

--# then a COALESCE test gives a nullable id
WITH x AS (SELECT id FROM member)
SELECT o.id
FROM x
LEFT JOIN request o ON o.member_id = x.id
WHERE coalesce(o.id, 0) >= 0
--> { id: number | null }

--# then IS DISTINCT FROM gives a nullable id
WITH x AS (SELECT id FROM member)
SELECT o.id
FROM x
LEFT JOIN request o ON o.member_id = x.id
WHERE o.id IS DISTINCT FROM 5
--> { id: number | null }

--# when a WHERE clause tests the USING column of an outer join
--# then a test on the LEFT JOIN USING column gives a nullable team name
SELECT id, t.name FROM member m LEFT JOIN team t USING (id) WHERE id = 1
--> { id: number; name: string | null }

--# then a test on the FULL JOIN USING column gives nullable side columns
SELECT id, m.first_name, t.name FROM member m FULL JOIN team t USING (id) WHERE id > 0
--> { id: number; first_name: string | null; name: string | null }

--# when a WHERE clause tests a relation other than the outer-joined one
--# then a test on one alias of a self join gives a nullable manager name
SELECT a.first_name, b.first_name AS manager FROM member a LEFT JOIN member b ON b.id = a.manager_id WHERE a.last_name = 'x'
--> { first_name: string; manager: string | null }

--# then the outer t.name is nullable when only a subquery's t is tested
SELECT m.id, t.name FROM member m LEFT JOIN team t ON t.id = m.team_id WHERE 'x' = (SELECT t.name FROM team t ORDER BY t.id LIMIT 1)
--> { id: number; name: string | null }

--# then a test on member gives a nullable name from a derived table named team
SELECT m.id, team.name FROM member m LEFT JOIN (SELECT id, name FROM team) AS team ON team.id = m.team_id WHERE m.first_name = 'a'
--> { id: number; name: string | null }
