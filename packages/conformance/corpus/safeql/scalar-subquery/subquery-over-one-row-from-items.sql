--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  nickname text
);

CREATE TABLE team (
  id bigint PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE guest_team (
  id bigint PRIMARY KEY,
  name text NOT NULL
);

CREATE FUNCTION skip_unnamed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF new.name = '' THEN
    RETURN NULL;
  END IF;
  RETURN new;
END
$$;

CREATE TRIGGER guest_team_skip BEFORE INSERT ON guest_team FOR EACH ROW EXECUTE FUNCTION skip_unnamed();

CREATE TABLE team_request (
  id bigint,
  name text NOT NULL
);

CREATE TABLE team_draft (
  id bigint PRIMARY KEY,
  name text NOT NULL
);

CREATE RULE team_draft_insert AS ON INSERT TO team_draft DO INSTEAD
  INSERT INTO team_request SELECT new.id, new.name WHERE new.name <> ''
  RETURNING team_request.id, team_request.name;

INSERT INTO member VALUES (1, NULL), (2, 'al');
INSERT INTO team VALUES (1, 'Core');

--# when a scalar subquery reads only FROM items that give one row
--# then a one-row VALUES list and a subquery without FROM give a non-null value
SELECT (SELECT v.x + s.n FROM (VALUES (1)) AS v (x), (SELECT 2 AS n) AS s) AS total
--> { total: number }

--# then an aggregate without GROUP BY gives a non-null value
SELECT (SELECT c.members FROM (SELECT count(*) AS members FROM member) AS c) AS members
--> { members: string }

--# then a WITH query that inserts one row gives a non-null value
WITH added AS (INSERT INTO team VALUES (2, 'Infra') RETURNING id)
SELECT (SELECT id FROM added) AS team_id
--> { team_id: string }

--# then a WHERE keeps the value nullable
SELECT m.id, (SELECT v.x FROM (VALUES (1)) AS v (x) WHERE v.x = m.id) AS one FROM member m
--> { id: number; one: number | null }

--# when the inserted row can be skipped
--# then ON CONFLICT DO NOTHING keeps the value nullable
WITH added AS (INSERT INTO team VALUES (1, 'Core') ON CONFLICT DO NOTHING RETURNING id)
SELECT (SELECT id FROM added) AS team_id
--> { team_id: string | null }

--# then a BEFORE trigger keeps the value nullable
WITH added AS (INSERT INTO guest_team VALUES (1, '') RETURNING id)
SELECT (SELECT id FROM added) AS team_id
--> { team_id: string | null }

--# then an INSTEAD rule keeps the value nullable
WITH added AS (INSERT INTO team_draft VALUES (1, '') RETURNING id)
SELECT (SELECT id FROM added) AS team_id
--> { team_id: string | null }
