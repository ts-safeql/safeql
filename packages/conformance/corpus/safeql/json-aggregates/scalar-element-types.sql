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

--# then ordered objects come back as an array of objects
SELECT jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'price', p.price) ORDER BY p.price DESC) AS catalog
FROM item p
--> { catalog: { id: number; title: string; price: number }[] | null }

--# then DISTINCT enum values come back as an array of labels
SELECT jsonb_agg(DISTINCT o.state) AS states
FROM request o
--> { states: ('cart' | 'paid' | 'shipped' | 'cancelled')[] | null }

--# then array columns come back as nested arrays
SELECT jsonb_agg(p.images) AS galleries, jsonb_agg(p.related) AS related
FROM item p
--> { galleries: string[][] | null; related: (number[] | null)[] | null }

--# then jsonb columns come back as any elements
SELECT jsonb_agg(p.attributes) AS attrs, jsonb_agg(c.address) AS addresses
FROM item p
CROSS JOIN member c
--> { attrs: any[] | null; addresses: any[] | null }

--# then numeric domain and real values come back as numbers
SELECT jsonb_agg(p.price) AS prices, jsonb_agg(p.weight_kg) AS weights, jsonb_agg(p.discount) AS discounts
FROM item p
--> { prices: number[] | null; weights: (number | null)[] | null; discounts: (number | null)[] | null }

--# then timestamp values come back as strings
SELECT jsonb_agg(o.placed_at ORDER BY o.placed_at) AS placed, jsonb_agg(c.signed_up) AS signed
FROM request o
JOIN member c ON c.id = o.member_id
--> { placed: (string | null)[] | null; signed: string[] | null }

--# then a column of a UNION comes back with nullable elements
SELECT jsonb_agg(x.label) AS labels
FROM (
  SELECT p.title AS label FROM item p
  UNION
  SELECT c.name FROM member c
) x
--> { labels: (string | null)[] | null }

--# then a CASE of literals comes back as an array of those literals
SELECT jsonb_agg(CASE WHEN p.stock > 0 THEN 'in-stock' ELSE 'sold-out' END) AS availability
FROM item p
--> { availability: ('in-stock' | 'sold-out')[] | null }

--# then ROW() values come back as objects with f1 and f2 keys
SELECT json_agg(row(p.id, p.title)) AS pairs
FROM item p
--> { pairs: { f1: number; f2: string }[] | null }

--# then json_build_array() pairs come back as arrays of numbers
SELECT json_agg(json_build_array(li.item_id, li.quantity)) AS pairs
FROM request_item li
--> { pairs: number[][] | null }
