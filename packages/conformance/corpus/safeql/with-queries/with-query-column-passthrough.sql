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
--# then a WHERE IS NOT NULL in the body makes editor_id non-null
WITH edited AS (
  SELECT id, editor_id FROM item WHERE editor_id IS NOT NULL
)
SELECT id, editor_id FROM edited
--> { id: number; editor_id: number }

--# then nullif() over a WITH query column is nullable
WITH display AS (
  SELECT id, coalesce(display_name, handle) AS name FROM member
)
SELECT id, nullif(name, '') AS name FROM display
--> { id: number; name: string | null }

--# then literal columns come back as 'en', a number and a nullable string
WITH settings AS (
  SELECT 'en' AS locale, 20 AS page_size, NULL::text AS theme
)
SELECT locale, page_size, theme FROM settings
--> { locale: 'en'; page_size: number; theme: string | null }

--# then handle || NULL is nullable and concat() with NULL is a string
WITH names AS (
  SELECT handle FROM member
)
SELECT handle || NULL::text AS broken, concat(handle, NULL::text) AS joined FROM names
--> { broken: string | null; joined: string }

--# then an unaliased coalesce() in the body is read as t.coalesce, a string
WITH t AS (
  SELECT coalesce(display_name, 'unknown') FROM member
)
SELECT t.coalesce FROM t
--> { coalesce: string }

--# then a star over an earlier WITH query returns its non-null id
WITH a AS (SELECT id FROM member),
     b AS (SELECT a.* FROM a)
SELECT * FROM b
--> { id: number }
