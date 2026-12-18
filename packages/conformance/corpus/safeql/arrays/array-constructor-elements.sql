--# setup

CREATE TYPE request_state AS ENUM ('cart', 'paid', 'shipped', 'cancelled');
CREATE DOMAIN price AS numeric(10, 2) CHECK (VALUE >= 0);
CREATE DOMAIN sku AS text NOT NULL CHECK (VALUE ~ '^[A-Z]{3}-[0-9]+$');

CREATE TABLE member (
  name text,
  phone text
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  code sku,
  price price NOT NULL,
  discount numeric(4, 2),
  stock int NOT NULL DEFAULT 0
);

CREATE TABLE request (
  state request_state NOT NULL DEFAULT 'cart'
);

CREATE TABLE request_item (
  item_id int NOT NULL REFERENCES item (id),
  unit_price price NOT NULL
);

--# when ARRAY[] lists columns or literals
--# then ARRAY[] of not-null columns has non-null elements
SELECT ARRAY[p.id, p.stock] AS numbers
FROM item p
--> { numbers: number[] }

--# then ARRAY[] of nullable columns has nullable elements
SELECT ARRAY[c.name, c.phone] AS contacts
FROM member c
--> { contacts: (string | null)[] }

--# then a NULL literal makes the elements nullable
SELECT ARRAY['a', NULL] AS letters, ARRAY[1, NULL, 3] AS numbers
--> { letters: ('a' | null)[]; numbers: (number | null)[] }

--# then text literals keep their values, unless the array is cast
SELECT ARRAY['a', 'b', 'a'] AS letters, ARRAY['a', 'b']::text[] AS cast_letters
--> { letters: ('a' | 'b')[]; cast_letters: string[] }

--# then a text literal beside a column is a string
SELECT ARRAY['a', c.name] AS letters
FROM member c
--> { letters: (string | null)[] }

--# then an empty array cast to text[] or int[] is non-null
SELECT ARRAY[]::text[] AS none, '{}'::int[] AS also_none
--> { none: string[]; also_none: number[] }

--# then a nested ARRAY[] is a 2D number array
SELECT ARRAY[[p.id, p.stock], [p.stock, p.id]] AS grid
FROM item p
--> { grid: number[][] }

--# when ARRAY[] holds enum or domain values
--# then ARRAY[] of enum values is an array of the enum labels
SELECT ARRAY[o.state, 'paid'::request_state] AS states
FROM request o
--> { states: ('cart' | 'paid' | 'shipped' | 'cancelled')[] }

--# then ARRAY[] of a numeric domain is a string array
SELECT ARRAY[p.price, li.unit_price] AS prices
FROM item p
JOIN request_item li ON li.item_id = p.id
--> { prices: string[] }

--# when ARRAY[] holds subqueries or casts
--# then ARRAY[] of two scalar subqueries has nullable elements
SELECT ARRAY[(SELECT min(price) FROM item), (SELECT max(price) FROM item)] AS bounds
--> { bounds: (string | null)[] }

--# then a nullable column, cast or not, makes the elements nullable
SELECT ARRAY[p.price::float8, p.discount::float8] AS numbers, ARRAY[p.id::text, p.code] AS labels
FROM item p
--> { numbers: (number | null)[]; labels: (string | null)[] }
