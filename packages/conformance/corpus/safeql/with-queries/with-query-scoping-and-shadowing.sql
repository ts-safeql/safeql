--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  motto text
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  handle text NOT NULL UNIQUE,
  nickname text,
  team_id integer REFERENCES team (id)
);

CREATE TABLE item (
  id integer PRIMARY KEY,
  member_id integer NOT NULL REFERENCES member (id),
  editor_id integer REFERENCES member (id),
  title text NOT NULL,
  body text,
  views integer NOT NULL DEFAULT 0
);

CREATE TABLE note (
  id integer PRIMARY KEY,
  item_id integer NOT NULL REFERENCES item (id),
  body text NOT NULL,
  score integer
);

--# when a WITH query body resolves names
--# then a body reads an earlier WITH query and IS NOT NULL makes nick non-null
WITH first AS (SELECT id, nickname FROM member), second AS (SELECT nickname AS nick FROM first WHERE nickname IS NOT NULL) SELECT nick FROM second
--> { nick: string }

--# then team in an earlier body is the table, so name is a non-null string
WITH names AS (SELECT name FROM team), team AS (SELECT 1 AS id) SELECT n.name, t.id FROM names n, team t
--> { name: string; id: number }

--# when a WITH query sits inside a subquery
--# then a nested WITH body reads an outer WITH query and editor_name is nullable
WITH outer_items AS (
  SELECT id, title, editor_id FROM item
)
SELECT x.title, x.editor_name
FROM (
  WITH inner_editors AS (
    SELECT op.title, e.nickname AS editor_name
    FROM outer_items op
    LEFT JOIN member e ON e.id = op.editor_id
  )
  SELECT title, editor_name FROM inner_editors
) x
--> { title: string; editor_name: string | null }

--# then max() over a WITH query in a scalar subquery is nullable
SELECT a.handle,
  (WITH mine AS (SELECT views FROM item WHERE member_id = a.id) SELECT max(views) FROM mine) AS top_views
FROM member a
--> { handle: string; top_views: number | null }

--# then an inner WITH query of the same name is read, so inner_v is nullable
WITH label AS (SELECT 1 AS v) SELECT l.v, (WITH label AS (SELECT name AS v FROM team) SELECT label.v FROM label ORDER BY label.v LIMIT 1) AS inner_v FROM label l
--> { v: number; inner_v: string | null }

--# when a WITH query is read inside EXISTS
--# then EXISTS over a WITH query comes back as a boolean
WITH flagged AS (
  SELECT item_id FROM note WHERE score < 0
)
SELECT p.title, EXISTS (SELECT 1 FROM flagged f WHERE f.item_id = p.id) AS has_flags FROM item p
--> { title: string; has_flags: boolean }

--# when a WITH query has the same name as a table
--# then an unqualified item reads the WITH query, so title is non-null
WITH item AS (
  SELECT id, body AS title FROM note
)
SELECT id, title FROM item
--> { id: number; title: string }

--# then public.item reads the table, so the left joined real_title is nullable
WITH item AS (
  SELECT id, body AS title FROM note
)
SELECT p.id, p.title, q.title AS real_title
FROM item p
LEFT JOIN public.item q ON q.id = p.id
--> { id: number; title: string; real_title: string | null }

--# then public.member reads the table and handle is a non-null string
WITH member AS (
  SELECT 1 AS id, NULL::text AS handle
)
SELECT handle FROM public.member
--> { handle: string }

--# when a write targets a table that a WITH query of the same name shadows
--# then INSERT RETURNING returns the table columns with a nullable motto
WITH team AS (SELECT 99 AS id, 'x' AS name) INSERT INTO team (id, name) SELECT id, name FROM team RETURNING id, name, motto
--> { id: number; name: string; motto: string | null }

--# then UPDATE RETURNING returns the table columns with a nullable nickname
WITH member AS (SELECT 1 AS id) UPDATE member SET nickname = 'n' WHERE id IN (SELECT id FROM member) RETURNING id, nickname, team_id
--> { id: number; nickname: string | null; team_id: number | null }
--~ nickname is never null: the statement sets nickname to 'n'

--# then DELETE RETURNING returns the table columns with a nullable motto
WITH team AS (SELECT 'gone'::text AS motto) DELETE FROM team WHERE motto IN (SELECT motto FROM team) RETURNING name, motto
--> { name: string; motto: string | null }
--~ motto is never null: WHERE keeps only the rows whose motto is 'gone'
