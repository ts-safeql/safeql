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
