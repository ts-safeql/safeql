--# setup
CREATE TYPE request_state AS ENUM ('cart', 'paid', 'shipped', 'cancelled');
CREATE DOMAIN sku AS text NOT NULL CHECK (VALUE ~ '^[A-Z]{3}-[0-9]+$');

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  email text NOT NULL
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  code sku
);

CREATE TABLE request (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  state request_state NOT NULL DEFAULT 'cart'
);

CREATE TABLE note (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  item_id int NOT NULL REFERENCES item (id),
  body text
);

--# when an aggregate gets a COALESCE default
--# then a FILTER aggregate with a '[]' default is a non-null array
SELECT p.id, coalesce(jsonb_agg(r.body) FILTER (WHERE r.body IS NOT NULL), '[]') AS bodies
FROM item p
LEFT JOIN note r ON r.item_id = p.id
GROUP BY p.id
--> { id: number; bodies: string[] }

--# then a '{}' default comes back as a union with an empty object
SELECT coalesce(jsonb_agg(c.email), '{}') AS emails
FROM member c
--> { emails: string[] | { } }

--# then a '[]'::json default gives a json_agg() array of nullable codes
SELECT coalesce(json_agg(p.code), '[]'::json) AS codes
FROM item p
--> { codes: (string | null)[] }

--# when a window frame or ROLLUP sets whether the input can be empty
--# then a window aggregate over its current row is a non-null array
SELECT o.id, jsonb_agg(o.id) OVER (PARTITION BY o.member_id ORDER BY o.id) AS so_far
FROM request o
--> { id: number; so_far: number[] }

--# then a ROLLUP total row makes the key and the array nullable
SELECT o.state, jsonb_agg(o.id) AS ids
FROM request o
GROUP BY ROLLUP (o.state)
--> { state: 'cart' | 'paid' | 'shipped' | 'cancelled' | null; ids: number[] | null }
