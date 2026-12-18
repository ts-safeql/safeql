--# setup
CREATE TABLE request (
  id integer PRIMARY KEY
);

CREATE TABLE request_change (
  id integer PRIMARY KEY,
  request_id integer NOT NULL REFERENCES request (id),
  amount numeric(10, 2)
);

--# when an expression reads a left joined table
--# then only amount * 2 is nullable, since coalesce fills the missing amount
WITH x AS (SELECT id FROM request)
SELECT x.id, r.amount * 2 AS doubled, coalesce(r.amount, 0) + 1 AS bumped
FROM x
LEFT JOIN request_change r ON r.request_id = x.id
--> { id: number; doubled: string | null; bumped: string }

--# then the whole left joined row is a nullable string
WITH x AS (SELECT id FROM request)
SELECT x.id, r FROM x LEFT JOIN request_change r ON r.request_id = x.id
--> { id: number; r: string | null }

--# then IS NULL and IS NOT NULL on the left joined row are non-null booleans
WITH x AS (SELECT id FROM request)
SELECT x.id, r IS NULL AS no_request_change, r.id IS NOT NULL AS request_changed
FROM x
LEFT JOIN request_change r ON r.request_id = x.id
--> { id: number; no_request_change: boolean; request_changed: boolean }
