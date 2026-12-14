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
