--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  email text NOT NULL UNIQUE,
  full_name text,
  referred_by integer REFERENCES member (id)
);

CREATE TABLE item (
  id integer PRIMARY KEY,
  sku text NOT NULL UNIQUE,
  title text NOT NULL
);

CREATE TABLE request (
  id integer PRIMARY KEY,
  member_id integer NOT NULL REFERENCES member (id)
);

CREATE TABLE request_item (
  request_id integer NOT NULL REFERENCES request (id),
  item_id integer NOT NULL REFERENCES item (id),
  quantity integer NOT NULL
);

--# when outer joins are chained or nested
--# then an inner join after a LEFT JOIN makes the joined columns non-null
WITH c AS (SELECT id, email FROM member)
SELECT c.email, o.id AS request_id, p.title
FROM c
LEFT JOIN request o ON o.member_id = c.id
JOIN request_item oi ON oi.request_id = o.id
JOIN item p ON p.id = oi.item_id
--> { email: string; request_id: number; title: string }

--# then an inner join nested under a LEFT JOIN gives nullable nested columns
WITH c AS (SELECT id, email FROM member)
SELECT c.email, oi.quantity, p.title
FROM c
LEFT JOIN (request o JOIN request_item oi ON oi.request_id = o.id JOIN item p ON p.id = oi.item_id)
  ON o.member_id = c.id
--> { email: string; quantity: number | null; title: string | null }

--# then a RIGHT JOIN with WHERE IS NULL gives a nullable item_id
WITH sold AS (SELECT DISTINCT item_id FROM request_item)
SELECT p.sku, s.item_id
FROM sold s
RIGHT JOIN item p ON p.id = s.item_id
WHERE s.item_id IS NULL
--> { sku: string; item_id: number | null }

--# then a LEFT JOIN on a nullable self reference gives nullable referrer columns
WITH me AS (SELECT id, email, referred_by FROM member)
SELECT me.email, ref.email AS referrer_email, ref.full_name AS referrer_name
FROM me
LEFT JOIN member ref ON ref.id = me.referred_by
--> { email: string; referrer_email: string | null; referrer_name: string | null }

--# then chained LEFT JOINs on the same table make both emails nullable
WITH x AS (SELECT id, referred_by FROM member)
SELECT r1.email AS referrer, r2.email AS grand_referrer
FROM x
LEFT JOIN member r1 ON r1.id = x.referred_by
LEFT JOIN member r2 ON r2.id = r1.referred_by
--> { referrer: string | null; grand_referrer: string | null }

--# then the cross joined columns before a LEFT JOIN are non-null
WITH sizes AS (SELECT 1 AS n UNION ALL SELECT 2)
SELECT s.n, p.sku
FROM sizes s
CROSS JOIN item p
LEFT JOIN request_item oi ON oi.item_id = p.id AND oi.quantity = s.n
--> { n: number; sku: string }

--# then a LEFT JOIN after a comma join makes only the right side nullable
SELECT p.sku, ref.email AS referrer_email
FROM item p, member m
LEFT JOIN member ref ON ref.id = m.referred_by
--> { sku: string; referrer_email: string | null }
