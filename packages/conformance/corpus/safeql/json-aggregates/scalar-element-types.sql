--# setup
CREATE TYPE request_state AS ENUM ('cart', 'paid', 'shipped', 'cancelled');
CREATE DOMAIN price AS numeric(10, 2) CHECK (VALUE >= 0);

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text,
  address jsonb,
  signed_up timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  title text NOT NULL,
  price price NOT NULL,
  discount numeric(4, 2),
  stock int NOT NULL DEFAULT 0,
  weight_kg real,
  attributes jsonb NOT NULL DEFAULT '{}',
  images text[] NOT NULL DEFAULT '{}',
  related int[]
);

CREATE TABLE request (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  state request_state NOT NULL DEFAULT 'cart',
  placed_at timestamptz
);

CREATE TABLE request_item (
  item_id int NOT NULL REFERENCES item (id),
  quantity int NOT NULL
);

--# when jsonb_agg() or json_agg() collects values
--# then a required text column gives a nullable array of strings
SELECT jsonb_agg(p.title) AS titles
FROM item p
--> { titles: string[] | null }

--# then a nullable column gives nullable elements
SELECT json_agg(c.name) AS names
FROM member c
--> { names: (string | null)[] | null }
