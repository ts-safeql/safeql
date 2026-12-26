--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  label text
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  name varchar(40) NOT NULL,
  nickname text,
  team_id integer REFERENCES team
);

CREATE VIEW member_label AS
  SELECT m.id, shown, initial
  FROM member m, coalesce(m.nickname, m.name) AS shown, CAST(m.nickname AS varchar) AS initial;

INSERT INTO team VALUES (1, 'Core', NULL), (2, 'Ops', 'on call');
INSERT INTO member VALUES (1, 'Ann', NULL, NULL), (2, 'Bob', 'Bobby', 1);

--# when COALESCE is called in FROM
--# then a not-null fallback makes the column non-null
SELECT m.id, shown FROM member m, coalesce(m.nickname, m.name) AS shown
--> { id: number; shown: string }

--# then the column is nullable when every argument can be NULL
SELECT m.id, shown FROM member m, coalesce(m.nickname, m.team_id::text) AS shown
--> { id: number; shown: string | null }

--# then the column without an alias is named coalesce and is non-null
SELECT coalesce FROM coalesce(NULL, 1)
--> { coalesce: number }

--# then the WITH ORDINALITY columns are non-null
SELECT c.v, c.n FROM coalesce(NULL, 1) WITH ORDINALITY AS c (v, n)
--> { v: number; n: string }

--# when GREATEST is called in FROM
--# then one not-null argument makes the column non-null
SELECT m.id, top FROM member m, greatest(m.id, m.team_id) AS top
--> { id: number; top: number }

--# when CAST is called in FROM
--# then the cast of a not-null column is non-null
SELECT m.id, code FROM member m, CAST(m.id AS text) AS code
--> { id: number; code: string }

--# then the cast of a nullable column is nullable
SELECT m.id, code FROM member m, CAST(m.team_id AS text) AS code
--> { id: number; code: string | null }

--# then a cast written as a function call is non-null for a not-null column
SELECT m.id, label FROM member m, text(m.name) AS label
--> { id: number; label: string }

--# when an outer join comes before or around the FROM item
--# then an argument from the left joined table keeps the column nullable
SELECT m.id, shown FROM member m LEFT JOIN team t ON t.id = m.team_id, coalesce(t.label, t.name) AS shown
--> { id: number; shown: string | null }

--# then the left joined column is nullable
SELECT m.id, shown FROM member m LEFT JOIN LATERAL coalesce(m.nickname, m.name) AS shown ON m.id > 1
--> { id: number; shown: string | null }

--# when a view reads COALESCE and CAST in FROM
--# then only the CAST of a nullable column is nullable
SELECT id, shown, initial FROM member_label
--> { id: number; shown: string; initial: string | null }

--# when a write reads COALESCE in FROM
--# then UPDATE FROM returns the value as non-null
UPDATE member SET nickname = shown FROM coalesce(NULL, 'none') AS shown RETURNING shown
--> { shown: string }

--# then DELETE USING returns the value as non-null
DELETE FROM member USING greatest(1, 2) AS top WHERE id = top RETURNING top
--> { top: number }
