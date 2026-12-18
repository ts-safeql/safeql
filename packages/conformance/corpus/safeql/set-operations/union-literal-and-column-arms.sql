--# setup
CREATE TYPE request_state AS ENUM ('cart', 'placed', 'shipped', 'cancelled');

CREATE TABLE item (
  sku text NOT NULL,
  title text NOT NULL
);

CREATE TABLE request (
  id integer PRIMARY KEY,
  state request_state NOT NULL
);

CREATE TABLE request_item (
  request_id integer NOT NULL REFERENCES request (id),
  quantity integer NOT NULL,
  unit_price numeric(10, 2) NOT NULL
);

CREATE TABLE request_change (
  request_id integer NOT NULL REFERENCES request (id),
  amount numeric(10, 2)
);

--# when UNION arms mix literals and columns
--# then an enum cast to text with a literal arm gives a string
SELECT state::text AS status FROM request
UNION ALL
SELECT 'other'
--> { status: string }

--# then two literal arms give a union of the literals
SELECT 'low' AS band
UNION ALL
SELECT 'high'
--> { band: 'low' | 'high' }

--# then a literal first arm with a text column arm gives a string
SELECT 'none' AS label
UNION ALL
SELECT title FROM item
--> { label: string }

--# then a literal in each table arm gives a union of the literals
SELECT 'cart' AS source, id FROM request WHERE state = 'cart'
UNION ALL
SELECT 'refund', request_id FROM request_change
UNION ALL
SELECT 'item', request_id FROM request_item
--> { source: 'cart' | 'refund' | 'item'; id: number }

--# then count() in each arm gives a string n
SELECT 'orders' AS kind, count(*) AS n FROM request
UNION ALL
SELECT 'refunds', count(*) FROM request_change
--> { kind: 'orders' | 'refunds'; n: string }

--# then sum() in each arm gives a nullable total
SELECT 'refunded' AS kind, sum(amount) AS total FROM request_change
UNION ALL
SELECT 'sold', sum(unit_price * quantity) FROM request_item
--> { kind: 'refunded' | 'sold'; total: string | null }

--# then a VALUES arm gives a string sku and title
SELECT sku, title FROM item
UNION ALL
VALUES ('gift', 'Gift card')
--> { sku: string; title: string }

--# then a NULL arm makes the literal column b nullable
SELECT 1 as a, 'b' as b UNION SELECT 2 as x, null as y
--> { a: number; b: 'b' | null }
