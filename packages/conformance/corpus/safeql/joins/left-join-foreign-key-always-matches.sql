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
--# then an extra ON condition makes the joined state nullable
SELECT oi.quantity, o.state
FROM request_item oi
LEFT JOIN request o ON o.id = oi.request_id AND o.state = 'shipped'
--> { quantity: number; state: 'cart' | 'placed' | 'shipped' | 'cancelled' | null }
