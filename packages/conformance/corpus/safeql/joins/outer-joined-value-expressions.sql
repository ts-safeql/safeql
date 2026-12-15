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
--# then IS NULL and IS NOT NULL on the left joined row are non-null booleans
WITH x AS (SELECT id FROM request)
SELECT x.id, r IS NULL AS no_request_change, r.id IS NOT NULL AS request_changed
FROM x
LEFT JOIN request_change r ON r.request_id = x.id
--> { id: number; no_request_change: boolean; request_changed: boolean }
