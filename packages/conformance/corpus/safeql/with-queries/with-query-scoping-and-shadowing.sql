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

--# then an inner WITH query of the same name is read, so inner_v is nullable
WITH label AS (SELECT 1 AS v) SELECT l.v, (WITH label AS (SELECT name AS v FROM team) SELECT label.v FROM label ORDER BY label.v LIMIT 1) AS inner_v FROM label l
--> { v: number; inner_v: string | null }
