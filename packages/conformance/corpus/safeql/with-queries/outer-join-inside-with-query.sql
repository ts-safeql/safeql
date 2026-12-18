--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  handle text NOT NULL UNIQUE,
  display_name text
);

CREATE TABLE item (
  id integer PRIMARY KEY,
  editor_id integer REFERENCES member (id)
);

CREATE TABLE note (
  item_id integer NOT NULL REFERENCES item (id),
  score integer
);

CREATE TABLE tag (
  name text NOT NULL UNIQUE
);

--# when a WITH query body contains a LEFT JOIN
--# then the left joined handle and upper() over the handle are nullable
WITH joined AS (
  SELECT p.id, e.handle AS editor_handle
  FROM item p
  LEFT JOIN member e ON e.id = p.editor_id
)
SELECT editor_handle, upper(editor_handle) AS shout FROM joined
--> { editor_handle: string | null; shout: string | null }

--# then an outer WHERE IS NOT NULL makes the handle non-null
WITH joined AS (
  SELECT p.id, e.handle AS editor_handle
  FROM item p
  LEFT JOIN member e ON e.id = p.editor_id
)
SELECT editor_handle FROM joined WHERE editor_handle IS NOT NULL
--> { editor_handle: string }

--# then a CASE that replaces NULL gives a non-null editor
WITH joined AS (
  SELECT p.id, e.handle
  FROM item p
  LEFT JOIN member e ON e.id = p.editor_id
)
SELECT id, CASE WHEN handle IS NULL THEN 'unedited' ELSE handle END AS editor FROM joined
--> { id: number; editor: string }

--# then an inner join on the left joined handle makes the handle non-null
WITH editor_name AS (
  SELECT p.id, a.display_name, a.handle
  FROM item p
  LEFT JOIN member a ON a.id = p.editor_id
)
SELECT en.handle, t.name
FROM editor_name en
JOIN tag t ON t.name = en.handle
--> { handle: string; name: string }

--# then a window over the LEFT JOIN gives a nullable score and a string rn
WITH ranked AS (
  SELECT p.id, c.score, row_number() OVER (PARTITION BY p.id ORDER BY c.score DESC) AS rn
  FROM item p LEFT JOIN note c ON c.item_id = p.id
)
SELECT id, score, rn FROM ranked WHERE rn = 1
--> { id: number; score: number | null; rn: string }
