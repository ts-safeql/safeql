--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  email text NOT NULL,
  full_name text
);

CREATE TABLE item (
  title text NOT NULL
);

CREATE TABLE request (
  id integer PRIMARY KEY,
  member_id integer NOT NULL REFERENCES member (id),
  note text
);

CREATE TABLE request_change (
  request_id integer NOT NULL REFERENCES request (id),
  reason text
);

--# when UNION arms differ in nullability
--# then a nullable full_name arm makes the name column nullable
SELECT full_name AS name FROM member
UNION
SELECT title FROM item
--> { name: string | null }

--# then a NULL::text arm and a nullable arm give a nullable reason
SELECT email, NULL::text AS reason FROM member
UNION ALL
SELECT c.email, r.reason FROM request_change r JOIN request o ON o.id = r.request_id JOIN member c ON c.id = o.member_id
--> { email: string; reason: string | null }

--# then an untyped NULL arm gives a nullable note
SELECT id, note FROM request
UNION ALL
SELECT id, NULL FROM request
--> { id: number; note: string | null }

--# then both columns are nullable when the nullable arm comes second
WITH labels AS (
  SELECT email AS a, email AS b FROM member
  UNION
  SELECT full_name, full_name FROM member
)
SELECT a, b FROM labels
--> { a: string | null; b: string | null }

--# then COALESCE over a union with a NULL arm gives a non-null x
SELECT coalesce(x, 'n/a') AS x FROM (
  SELECT full_name AS x FROM member
  UNION ALL
  SELECT NULL
) u
--> { x: string }
