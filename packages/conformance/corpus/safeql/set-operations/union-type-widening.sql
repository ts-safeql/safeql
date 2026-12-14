--# setup
CREATE TYPE request_state AS ENUM ('cart', 'placed', 'shipped', 'cancelled');

CREATE TABLE item (
  id integer PRIMARY KEY,
  sku text NOT NULL
);

CREATE TABLE request (
  state request_state NOT NULL,
  placed_at timestamptz,
  note text
);

CREATE TABLE request_item (
  quantity integer NOT NULL,
  unit_price numeric(10, 2) NOT NULL
);

--# when UNION arms are combined into one column type
--# then integer and numeric arms widen to a numeric string
SELECT quantity AS amount FROM request_item
UNION ALL
SELECT unit_price FROM request_item
--> { amount: string }

--# then two arms of the same enum give the enum's labels
SELECT state FROM request WHERE placed_at IS NULL
UNION
SELECT state FROM request WHERE note IS NOT NULL
--> { state: 'cart' | 'placed' | 'shipped' | 'cancelled' }
