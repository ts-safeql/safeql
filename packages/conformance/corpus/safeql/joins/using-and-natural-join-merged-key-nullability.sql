--# setup
CREATE TYPE request_state AS ENUM ('cart', 'placed', 'shipped', 'cancelled');

CREATE TABLE request (
  id integer PRIMARY KEY,
  state request_state NOT NULL
);

CREATE TABLE request_item (
  request_id integer NOT NULL REFERENCES request (id),
  quantity integer NOT NULL
);

CREATE TABLE request_change (
  request_id integer NOT NULL REFERENCES request (id),
  amount numeric(10, 2)
);

--# when tables are joined with USING or NATURAL
--# then an inner join USING gives a non-null merged key
WITH a AS (SELECT id AS request_id, state FROM request)
SELECT request_id, state, quantity FROM a JOIN request_item USING (request_id)
--> { request_id: number; state: 'cart' | 'placed' | 'shipped' | 'cancelled'; quantity: number }

--# then a NATURAL JOIN gives a non-null merged key
WITH a AS (SELECT id AS request_id, state FROM request),
     b AS (SELECT request_id, quantity FROM request_item)
SELECT request_id, state, quantity FROM a NATURAL JOIN b
--> { request_id: number; state: 'cart' | 'placed' | 'shipped' | 'cancelled'; quantity: number }
