--# setup
CREATE TABLE team (
  id integer PRIMARY KEY
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  team_id integer NOT NULL REFERENCES team (id)
);

INSERT INTO team VALUES (1);

--# when a LEFT JOIN key comes from a row the same statement wrote
--# then joined is nullable after an INSERT, as the join cannot see the new row
WITH added AS (INSERT INTO team VALUES (2) RETURNING id)
SELECT a.id AS added, t.id AS joined
FROM added a
LEFT JOIN team t ON t.id = a.id
--> { added: number; joined: number | null }

--# then joined is nullable after an UPDATE of the key
WITH moved AS (UPDATE team SET id = id + 10 RETURNING id)
SELECT m.id AS moved, t.id AS joined
FROM moved m
LEFT JOIN team t ON t.id = m.id
--> { moved: number; joined: number | null }

--# then joined is nullable when a foreign key points at a row added just now
WITH new_team AS (INSERT INTO team VALUES (3) RETURNING id),
added AS (INSERT INTO member SELECT 1, id FROM new_team RETURNING team_id)
SELECT a.team_id, t.id AS joined
FROM added a
LEFT JOIN team t ON t.id = a.team_id
--> { team_id: number; joined: number | null }
