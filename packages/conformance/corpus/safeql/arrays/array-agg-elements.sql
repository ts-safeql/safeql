--# setup

CREATE TYPE request_state AS ENUM ('cart', 'paid', 'shipped', 'cancelled');
CREATE DOMAIN price AS numeric(10, 2) CHECK (VALUE >= 0);

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  email text NOT NULL UNIQUE
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  title text NOT NULL,
  price price NOT NULL,
  weight_kg real,
  attributes jsonb NOT NULL DEFAULT '{}',
  images text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE request (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  state request_state NOT NULL DEFAULT 'cart',
  notes json
);

CREATE TABLE request_item (
  request_id int NOT NULL REFERENCES request (id),
  item_id int NOT NULL REFERENCES item (id)
);

CREATE TABLE note (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  item_id int NOT NULL REFERENCES item (id),
  stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
  body text
);

--# when array_agg() is filtered or wrapped
--# then array_agg() FILTER over a left join is a nullable array of numbers
SELECT p.id, array_agg(r.stars) FILTER (WHERE r.stars IS NOT NULL) AS stars
FROM item p
LEFT JOIN note r ON r.item_id = p.id
GROUP BY p.id
--> { id: number; stars: number[] | null }

--# then COALESCE with '{}' makes the filtered array non-null
SELECT c.id, coalesce(array_agg(o.id) FILTER (WHERE o.id IS NOT NULL), '{}') AS requests
FROM member c
LEFT JOIN request o ON o.member_id = c.id
GROUP BY c.id
--> { id: number; requests: number[] }

--# when array_agg() takes rows
--# then array_agg() of a ROW() is unparsed record[] text, a nullable string
SELECT array_agg(row(o.id, o.state)) AS rows
FROM request o
--> { rows: string | null }

--# then array_agg() of a table row is a nullable string array
SELECT array_agg(r) AS notes
FROM note r
--> { notes: string[] | null }

--# when array_agg() takes an array or enum column
--# then array_agg() of a text[] column is a nullable 2D array
SELECT array_agg(p.images) AS galleries
FROM item p
WHERE cardinality(p.images) = 2
--> { galleries: string[][] | null }

--# then array_agg(DISTINCT) of an enum is a nullable array of enum labels
SELECT array_agg(DISTINCT o.state) AS states
FROM request o
--> { states: ('cart' | 'paid' | 'shipped' | 'cancelled')[] | null }

--# when array_agg() runs in a subquery or a WITH query
--# then array_agg() in a scalar subquery is nullable with nullable elements
SELECT p.id, (SELECT array_agg(r.body) FROM note r WHERE r.item_id = p.id) AS bodies
FROM item p
--> { id: number; bodies: (string | null)[] | null }

--# then array_agg() of WITH query arrays per group is a non-null 2D array
WITH carts AS (
  SELECT o.member_id, array_agg(li.item_id) AS items
  FROM request o
  JOIN request_item li ON li.request_id = o.id
  GROUP BY o.id
)
SELECT c.email, array_agg(carts.items) AS carts
FROM member c
LEFT JOIN carts ON carts.member_id = c.id
GROUP BY c.email
--> { email: string; carts: number[][] }

--# when array_agg() takes json and jsonb columns
--# then the arrays of JSON values are typed any[] and nullable
SELECT array_agg(p.attributes) AS attrs, array_agg(o.notes) AS notes
FROM item p
CROSS JOIN request o
--> { attrs: any[] | null; notes: any[] | null }

--# when array_agg() reads a UNION ALL with a NULL branch
--# then the array of titles and NULL has nullable elements
SELECT array_agg(x.v) AS values
FROM (
  SELECT p.title AS v FROM item p
  UNION ALL
  SELECT NULL
) x
--> { values: (string | null)[] }

--# when array_agg() takes bigint, numeric and real values
--# then bigint and numeric elements come back as strings, real as numbers
SELECT array_agg(p.id::bigint) AS ids, array_agg(p.price) AS prices, array_agg(p.weight_kg) AS weights
FROM item p
--> { ids: string[] | null; prices: string[] | null; weights: (number | null)[] | null }
