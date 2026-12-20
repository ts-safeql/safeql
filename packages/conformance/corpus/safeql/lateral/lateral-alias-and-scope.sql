--# setup
CREATE TABLE item (
  id integer PRIMARY KEY,
  name text NOT NULL,
  floor integer
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  phone text
);

CREATE TABLE request (
  item_id integer NOT NULL,
  member_id integer,
  price numeric(10, 2)
);

--# when a LATERAL subquery has its own aliases or reads an outer alias
--# then the alias list renames count() to n and the nullable sum() to total
SELECT r.name, s.n, s.total
FROM item r
CROSS JOIN LATERAL (SELECT count(*), sum(price) FROM request WHERE item_id = r.id) AS s (n, total)
--> { name: string; n: string; total: string | null }

--# then swapped aliases give a the nullable floor and b the string name
SELECT x.a, x.b
FROM item r
CROSS JOIN LATERAL (SELECT r.name, r.floor) AS x (b, a)
--> { a: number | null; b: string }

--# then an inner alias r hides the outer item r and price is nullable
SELECT r.name, b.price
FROM item r
LEFT JOIN LATERAL (
  SELECT r.price FROM (SELECT price FROM request WHERE item_id = r.id) AS r
) b ON true
--> { name: string; price: string | null }

--# then member.phone comes from the LATERAL alias member and is nullable
SELECT item.name, member.phone
FROM item
LEFT JOIN LATERAL (
  SELECT g.phone FROM member g JOIN request b ON b.member_id = g.id WHERE b.item_id = item.id LIMIT 1
) AS member ON true
--> { name: string; phone: string | null }

--# then the query fails because the outer column r.missing does not exist
SELECT r.name, b.total
FROM item r
CROSS JOIN LATERAL (SELECT sum(price) AS total FROM request WHERE item_id = r.missing) b
--> !! postgres-error: column r.missing does not exist

--# when a subquery that is not LATERAL uses a name an item beside it has
--# then the name in the subquery is the subquery's own row
SELECT x.doc FROM item request, (SELECT to_jsonb(request) AS doc FROM request) AS x
--> { doc: { item_id: number; member_id: number | null; price: number | null } }

--# then the name in a WITH query is the WITH query's own row
WITH x AS (SELECT to_jsonb(request) AS doc FROM request) SELECT x.doc FROM item request, x
--> { doc: { item_id: number; member_id: number | null; price: number | null } }

--# then a LATERAL subquery with no FROM reads the item beside it
SELECT x.doc FROM item request, LATERAL (SELECT to_jsonb(request) AS doc) AS x
--> { doc: { id: number; name: string; floor: number | null } }
