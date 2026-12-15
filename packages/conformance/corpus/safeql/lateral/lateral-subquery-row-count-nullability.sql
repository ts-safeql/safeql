--# setup
CREATE TABLE item (
  id integer PRIMARY KEY,
  name text NOT NULL,
  floor integer,
  capacity integer NOT NULL
);

CREATE TABLE request (
  id integer PRIMARY KEY,
  item_id integer NOT NULL,
  member_id integer,
  during tstzrange NOT NULL,
  nights int4multirange,
  price numeric(10, 2),
  cancelled boolean NOT NULL DEFAULT false
);

--# when a LATERAL subquery returns zero, one or many rows
--# then SELECT * over LEFT JOIN LATERAL gives nullable request_id and price
SELECT *
FROM item r
LEFT JOIN LATERAL (SELECT id AS request_id, price FROM request WHERE item_id = r.id LIMIT 1) b ON true
--> { id: number; name: string; floor: number | null; capacity: number; request_id: number | null; price: string | null }
