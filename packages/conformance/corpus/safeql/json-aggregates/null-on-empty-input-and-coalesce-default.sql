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
