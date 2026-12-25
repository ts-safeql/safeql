--# setup
CREATE TYPE place AS (city text, zip text);

CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  lead_id integer,
  seat place NOT NULL,
  tags text[] NOT NULL,
  settings jsonb NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  nickname text,
  team_id integer,
  desk place NOT NULL
);

INSERT INTO team VALUES
  (1, 'Core', 1, ROW('Oslo', NULL), ARRAY['a', NULL], '{"open": true}'),
  (2, 'Data', NULL, ROW('Rome', '1'), '{}', '{"open": "yes"}');
INSERT INTO member VALUES
  (1, 'Ada', NULL, 1, ROW('Oslo', NULL)),
  (2, 'Alan', 'al', NULL, ROW('Rome', '1')),
  (5, 'Grace', 'gh', 2, ROW(NULL, NULL));

--# when the value and the subquery's column are never null
--# then IN and NOT IN are non-null
SELECT m.id, m.id IN (SELECT t.id FROM team t) AS leads, m.id NOT IN (SELECT t.id FROM team t) AS follows FROM member m
--> { id: number; leads: boolean; follows: boolean }

--# then ANY and ALL are non-null with any built-in comparison
SELECT m.id = ANY (SELECT t.id FROM team t) AS equal, m.id <> ALL (SELECT t.id FROM team t) AS other, m.id > ALL (SELECT t.id FROM team t) AS above, m.first_name ILIKE ANY (SELECT t.name FROM team t) AS alike FROM member m
--> { equal: boolean; other: boolean; above: boolean; alike: boolean }

--# then a UNION, VALUES or WITH query as the subquery is non-null
SELECT m.id IN (SELECT 1 UNION SELECT t.id FROM team t) AS united, m.first_name IN (VALUES ('Ada'), ('Alan')) AS listed, m.id IN (WITH core AS (SELECT t.id FROM team t WHERE t.name = 'Core') SELECT id FROM core) AS core FROM member m
--> { united: boolean; listed: boolean; core: boolean }

--# then rows, arrays, composites and jsonb with nulls inside are non-null
SELECT t.tags = ANY (SELECT x.tags FROM team x) AS tagged, t.seat IN (SELECT m.desk FROM member m) AS seated, t.settings IN (SELECT x.settings FROM team x) AS configured, t IN (SELECT x FROM team x) AS itself FROM team t
--> { tagged: boolean; seated: boolean; configured: boolean; itself: boolean }

--# when a condition removes the nulls
--# then the test is non-null
SELECT
  t.id IN (SELECT m.team_id FROM member m WHERE m.team_id IS NOT NULL) AS staffed,
  CASE WHEN t.lead_id IS NOT NULL THEN t.lead_id IN (SELECT m.id FROM member m) ELSE false END AS led
FROM team t
--> { staffed: boolean; led: boolean }

--# when the tested value can be null
--# then a nullable column is nullable
SELECT m.team_id IN (SELECT t.id FROM team t) AS listed, m.team_id <> ALL (SELECT t.id FROM team t) AS other FROM member m
--> { listed: boolean | null; other: boolean | null }

--# then a column of a left joined table is nullable
SELECT t.id IN (SELECT x.id FROM team x) AS listed FROM member m LEFT JOIN team t ON t.id = m.team_id
--> { listed: boolean | null }

--# when the subquery's column can be null
--# then a nullable column, UNION arm or aggregate makes it nullable
SELECT
  m.id IN (SELECT t.lead_id FROM team t) AS leads,
  m.id NOT IN (SELECT t.id FROM team t UNION SELECT t.lead_id FROM team t) AS follows,
  m.id IN (SELECT max(t.id) FROM team t WHERE t.lead_id = m.id) AS newest
FROM member m
--> { leads: boolean | null; follows: boolean | null; newest: boolean | null }

--# when a row is compared with a subquery
--# then it is non-null when every column is
SELECT (m.id, m.first_name) IN (SELECT t.id, t.name FROM team t) AS same FROM member m
--> { same: boolean }

--# then it is nullable when a column on either side can be null
SELECT (m.id, m.team_id) IN (SELECT t.id, t.id FROM team t) AS tested, (m.id, m.id) IN (SELECT t.id, t.lead_id FROM team t) AS listed FROM member m
--> { tested: boolean | null; listed: boolean | null }
