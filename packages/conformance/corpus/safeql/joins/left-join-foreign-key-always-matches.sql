--# setup
CREATE TYPE request_state AS ENUM ('cart', 'placed', 'shipped', 'cancelled');

CREATE TABLE item (
  id integer PRIMARY KEY,
  sku text NOT NULL UNIQUE,
  discontinued_at date
);

CREATE TABLE request (
  id integer PRIMARY KEY,
  state request_state NOT NULL,
  placed_at timestamptz
);

CREATE TABLE request_item (
  request_id integer NOT NULL REFERENCES request (id),
  item_id integer NOT NULL REFERENCES item (id),
  quantity integer NOT NULL
);

--# when a LEFT JOIN follows a not-null foreign key
--# then only discontinued_at is nullable among the joined item columns
WITH lines AS (SELECT request_id, item_id, quantity FROM request_item)
SELECT l.quantity, p.sku, p.discontinued_at
FROM lines l
LEFT JOIN item p ON p.id = l.item_id
--> { quantity: number; sku: string; discontinued_at: Date | null }

--# then only placed_at is nullable among the joined request columns
SELECT oi.quantity, o.state, o.placed_at
FROM request_item oi
LEFT JOIN request o ON o.id = oi.request_id
--> { quantity: number; state: 'cart' | 'placed' | 'shipped' | 'cancelled'; placed_at: Date | null }

--# then an extra ON condition makes the joined state nullable
SELECT oi.quantity, o.state
FROM request_item oi
LEFT JOIN request o ON o.id = oi.request_id AND o.state = 'shipped'
--> { quantity: number; state: 'cart' | 'placed' | 'shipped' | 'cancelled' | null }

--# when a LEFT JOIN matches a table to itself on the primary key
--# then the self-joined sku is non-null
SELECT p.id, self.sku FROM item p LEFT JOIN item self ON self.id = p.id
--> { id: number; sku: string }

--# when a LEFT JOIN is ON false
--# then the joined sku is nullable
WITH x AS (SELECT 1 AS one)
SELECT x.one, p.sku FROM x LEFT JOIN item p ON false
--> { one: number; sku: string | null }
