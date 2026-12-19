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
--# then LEFT JOIN LATERAL with LIMIT 1 makes the subquery columns nullable
SELECT r.name, b.id AS request_id, b.price
FROM item r
LEFT JOIN LATERAL (
  SELECT id, price FROM request WHERE request.item_id = r.id ORDER BY lower(during) DESC LIMIT 1
) b ON true
--> { name: string; request_id: number | null; price: string | null }

--# then CROSS JOIN LATERAL with LIMIT 1 gives a number request_id, nullable price
SELECT r.name, b.id AS request_id, b.price
FROM item r
CROSS JOIN LATERAL (
  SELECT id, price FROM request WHERE request.item_id = r.id ORDER BY lower(during) DESC LIMIT 1
) b
--> { name: string; request_id: number; price: string | null }

--# then a comma LATERAL aggregate gives a string count and a nullable sum
SELECT r.name, s.requests, s.revenue
FROM item r,
LATERAL (SELECT count(*) AS requests, sum(price) AS revenue FROM request WHERE item_id = r.id) s
--> { name: string; requests: string; revenue: string | null }

--# then a second LATERAL that reads the first gives nullable id and nights
SELECT r.name, first.id, second.nights
FROM item r
LEFT JOIN LATERAL (SELECT id FROM request WHERE item_id = r.id LIMIT 1) first ON true
LEFT JOIN LATERAL (SELECT nights FROM request WHERE id = first.id) second ON true
--> { name: string; id: number | null; nights: string | null }

--# then LEFT JOIN LATERAL with an ON condition gives a nullable id
SELECT r.name, b.id
FROM item r
LEFT JOIN LATERAL (SELECT id, cancelled FROM request WHERE item_id = r.id) b ON NOT b.cancelled
--> { name: string; id: number | null }

--# then JOIN LATERAL ON price > 0 makes the subquery columns non-null
SELECT r.name, b.id, b.price
FROM item r
JOIN LATERAL (SELECT id, price FROM request WHERE item_id = r.id) b ON b.price > 0
--> { name: string; id: number; price: string }

--# then jsonb_build_object() from INNER JOIN LATERAL is a non-null object
SELECT i.snapshot
FROM request b
INNER JOIN LATERAL (
  SELECT jsonb_build_object('name', r.name) AS snapshot FROM item r WHERE r.id = b.item_id
) i ON true
--> { snapshot: { name: string } }

--# then SELECT * over LEFT JOIN LATERAL gives nullable request_id and price
SELECT *
FROM item r
LEFT JOIN LATERAL (SELECT id AS request_id, price FROM request WHERE item_id = r.id LIMIT 1) b ON true
--> { id: number; name: string; floor: number | null; capacity: number; request_id: number | null; price: string | null }

--# then a grouped LEFT JOIN LATERAL gives nullable member_id and spent
SELECT r.name, per_member.member_id, per_member.spent
FROM item r
LEFT JOIN LATERAL (
  SELECT member_id, sum(price) AS spent FROM request WHERE item_id = r.id GROUP BY member_id
) per_member ON true
--> { name: string; member_id: number | null; spent: string | null }

--# then max() over a nested LATERAL is nullable
SELECT r.name, outer_l.max_price
FROM item r
LEFT JOIN LATERAL (
  SELECT max(inner_l.price) AS max_price
  FROM LATERAL (SELECT price FROM request WHERE item_id = r.id) inner_l
) outer_l ON true
--> { name: string; max_price: string | null }

--# when a LATERAL subquery reads a NOT NULL column of its own table
--# then the column read through a derived table stays non-null
SELECT r.name, b.during
FROM item r
CROSS JOIN LATERAL (
  SELECT d.during FROM (SELECT item_id, during FROM request) AS d WHERE d.item_id = r.id LIMIT 1
) b
--> { name: string; during: string }

--# then the column beside a set operation in WHERE stays non-null
SELECT r.name, b.during
FROM item r
CROSS JOIN LATERAL (
  SELECT during FROM request WHERE item_id = r.id AND member_id IN (SELECT 1 UNION SELECT 2)
) b
--> { name: string; during: string }

--# then a UNION ALL of two NOT NULL columns stays non-null
SELECT r.name, b.size
FROM item r
CROSS JOIN LATERAL (
  SELECT id AS size FROM request WHERE item_id = r.id UNION ALL SELECT r.capacity
) b
--> { name: string; size: number }

--# then the column of a LEFT JOIN LATERAL is nullable
SELECT r.name, b.during
FROM item r
LEFT JOIN LATERAL (
  SELECT d.during FROM (SELECT item_id, during FROM request) AS d WHERE d.item_id = r.id LIMIT 1
) b ON true
--> { name: string; during: string | null }
