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

CREATE FOREIGN DATA WRAPPER archive_wrapper;
CREATE SERVER archive_server FOREIGN DATA WRAPPER archive_wrapper;

CREATE TABLE team_log (
  id bigint NOT NULL,
  name text NOT NULL
) PARTITION BY RANGE (id);

CREATE FOREIGN TABLE team_log_old PARTITION OF team_log FOR VALUES FROM (0) TO (100) SERVER archive_server;

CREATE TYPE tally AS (count integer, label text);

CREATE TABLE score (
  id integer PRIMARY KEY,
  tally tally NOT NULL
);

INSERT INTO score VALUES (1, ROW(3, 'win'));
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

--# then a composite field named count is not count(), so no match gives NULL
SELECT (SELECT 1 FROM score s WHERE s.id = v.x ORDER BY (s.tally).count) AS one FROM (VALUES (1), (-1)) AS v (x)
--> { one: number | null }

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

--# then a foreign partition keeps the value nullable
WITH added AS (INSERT INTO team_log VALUES (1, 'Core') RETURNING id)
SELECT (SELECT 1 FROM added) AS one
--> { one: number | null }
--~ runtime error: foreign-data wrapper "archive_wrapper" has no handler (55000)
