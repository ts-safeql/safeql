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

--# then a VALUES arm gives a string sku and title
SELECT sku, title FROM item
UNION ALL
VALUES ('gift', 'Gift card')
--> { sku: string; title: string }

--# then a NULL arm makes the literal column b nullable
SELECT 1 as a, 'b' as b UNION SELECT 2 as x, null as y
--> { a: number; b: 'b' | null }
