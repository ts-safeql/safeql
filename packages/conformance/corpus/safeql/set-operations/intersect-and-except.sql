--# setup
CREATE TYPE request_state AS ENUM ('cart', 'placed', 'shipped', 'cancelled');

CREATE TABLE member (
  id integer PRIMARY KEY,
  full_name text,
  referred_by integer REFERENCES member (id)
);

CREATE TABLE item (
  id integer PRIMARY KEY,
  title text NOT NULL,
  discontinued_at date
);

CREATE TABLE request (
  member_id integer NOT NULL REFERENCES member (id),
  state request_state NOT NULL
);

CREATE TABLE request_item (
  item_id integer NOT NULL REFERENCES item (id)
);

--# when arms are combined with INTERSECT or EXCEPT
--# then an INTERSECT of non-null columns is non-null
SELECT member_id FROM request WHERE state = 'shipped'
INTERSECT
SELECT member_id FROM request WHERE state = 'cancelled'
--> { member_id: number }

--# then an INTERSECT with one non-null arm gives a non-null full_name
SELECT full_name FROM member
INTERSECT
SELECT title FROM item
--> { full_name: string }

--# then an EXCEPT with a nullable left arm gives a nullable full_name
SELECT full_name FROM member
EXCEPT
SELECT title FROM item
--> { full_name: string | null }

--# then EXCEPT ALL of a non-null column gives a non-null item_id
SELECT item_id FROM request_item
EXCEPT ALL
SELECT id FROM item WHERE discontinued_at IS NOT NULL
--> { item_id: number }

--# then a UNION with a parenthesized INTERSECT gives a non-null id
SELECT id FROM member
UNION
(SELECT member_id FROM request INTERSECT SELECT referred_by FROM member)
--> { id: number }
