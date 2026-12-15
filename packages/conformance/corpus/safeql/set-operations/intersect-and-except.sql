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

--# then EXCEPT ALL of a non-null column gives a non-null item_id
SELECT item_id FROM request_item
EXCEPT ALL
SELECT id FROM item WHERE discontinued_at IS NOT NULL
--> { item_id: number }
