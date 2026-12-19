--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  email text NOT NULL
);

CREATE TABLE item (
  id integer PRIMARY KEY,
  sku text NOT NULL
);

CREATE TABLE request (
  id integer PRIMARY KEY,
  member_id integer NOT NULL REFERENCES member (id)
);

CREATE TABLE request_item (
  item_id integer NOT NULL REFERENCES item (id),
  quantity integer NOT NULL
);

CREATE TABLE request_change (
  request_id integer NOT NULL REFERENCES request (id)
);

--# when a set operation sits inside a larger query
--# then arms with their own ORDER BY and LIMIT give a non-null string code
(SELECT sku AS code FROM item ORDER BY sku LIMIT 3)
UNION ALL
(SELECT email FROM member ORDER BY email LIMIT 3)
ORDER BY code
--> { code: string }

--# then a left-joined UNION ALL gives the literals or null
SELECT c.email, u.what
FROM member c
LEFT JOIN (
  SELECT member_id, 'order' AS what FROM request
  UNION ALL
  SELECT o.member_id, 'refund' FROM request_change r JOIN request o ON o.id = r.request_id
) u ON u.member_id = c.id
--> { email: string; what: 'order' | 'refund' | null }

--# then max() over a UNION ALL with a constant 0 arm gives a non-null most
SELECT p.sku,
  (SELECT max(n) FROM (SELECT quantity AS n FROM request_item WHERE item_id = p.id UNION ALL SELECT 0) q) AS most
FROM item p
--> { sku: string; most: number }

--# when set operations sit in other parts of the statement
--# then a column read from a table in the outer query stays non-null
SELECT c.email
FROM member c
WHERE c.id IN (
  SELECT member_id FROM request
  UNION
  SELECT o.member_id FROM request_change r JOIN request o ON o.id = r.request_id
  EXCEPT
  SELECT 0
)
--> { email: string }

--# then a column joined beside set operations in WITH queries stays non-null
WITH bought AS (
  SELECT item_id AS id FROM request_item
  INTERSECT
  SELECT id FROM item
),
seen AS (
  SELECT id FROM item
  UNION ALL
  SELECT id FROM request
)
SELECT p.sku, (SELECT count(*) FROM seen) AS seen_count
FROM item p
JOIN bought b ON b.id = p.id
--> { sku: string; seen_count: string }
