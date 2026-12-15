--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  handle text NOT NULL UNIQUE,
  display_name text
);

CREATE TABLE item (
  id integer PRIMARY KEY,
  editor_id integer
);

--# when columns pass through a WITH query
--# then nullif() over a WITH query column is nullable
WITH display AS (
  SELECT id, coalesce(display_name, handle) AS name FROM member
)
SELECT id, nullif(name, '') AS name FROM display
--> { id: number; name: string | null }

--# then a star over an earlier WITH query returns its non-null id
WITH a AS (SELECT id FROM member),
     b AS (SELECT a.* FROM a)
SELECT * FROM b
--> { id: number }
