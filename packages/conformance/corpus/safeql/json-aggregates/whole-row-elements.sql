--# setup
CREATE TYPE request_state AS ENUM ('cart', 'paid', 'shipped', 'cancelled');
CREATE DOMAIN price AS numeric(10, 2) CHECK (VALUE >= 0);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  title text NOT NULL
);

CREATE TABLE request (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL,
  state request_state NOT NULL DEFAULT 'cart',
  coupon text,
  placed_at timestamptz,
  total price,
  notes json
);

CREATE TABLE request_item (
  request_id int NOT NULL REFERENCES request (id),
  item_id int NOT NULL REFERENCES item (id),
  quantity int NOT NULL,
  unit_price price NOT NULL
);

CREATE TABLE note (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  item_id int NOT NULL REFERENCES item (id),
  member_id int,
  stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
  body text
);

--# when jsonb_agg() or json_agg() collects whole rows
--# then table rows come back as a nullable array of row objects
SELECT jsonb_agg(r) AS notes
FROM note r
--> { notes: { id: number; item_id: number; member_id: number | null; stars: number; body: string | null }[] | null }

--# then json columns of the rows come back as any
SELECT json_agg(o) AS request
FROM request o
--> { request: { id: number; member_id: number; state: 'cart' | 'paid' | 'shipped' | 'cancelled'; coupon: string | null; placed_at: string | null; total: number | null; notes: any }[] | null }

--# then WITH query rows come back as objects of the WITH query columns
WITH paid AS (
  SELECT o.id, o.total, o.placed_at FROM request o WHERE o.state = 'paid'
)
SELECT jsonb_agg(paid) AS paid_request
FROM paid
--> { paid_request: { id: number; total: number | null; placed_at: string | null }[] | null }

--# then derived table rows come back as objects of the derived columns
SELECT json_agg(t) AS lines
FROM (
  SELECT li.request_id, p.title, li.quantity, li.unit_price
  FROM request_item li
  JOIN item p ON p.id = li.item_id
) t
--> { lines: { request_id: number; title: string; quantity: number; unit_price: number }[] | null }

--# then a LEFT JOIN inside the derived table makes quantity nullable
SELECT json_agg(t) AS lines
FROM (
  SELECT p.title, li.quantity
  FROM item p
  LEFT JOIN request_item li ON li.item_id = p.id
) t
--> { lines: { title: string; quantity: number | null }[] | null }
