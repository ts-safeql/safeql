--# min_version 170000

--# setup
CREATE SCHEMA shipping;
CREATE TYPE shipping.carrier AS ENUM ('post', 'courier');
CREATE TYPE item_state AS ENUM ('new', 'sold');
CREATE DOMAIN score AS integer CHECK (VALUE >= 0);
CREATE TYPE place AS (city text, floor integer);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  payload jsonb NOT NULL
);

INSERT INTO item (payload) VALUES
  ('[{"n": 1, "t": "a", "ok": true, "price": 1.5, "code": "ab", "big": 9, "at": "2026-01-01", "state": "new", "points": 3, "home": {"city": "Rome", "floor": 2}, "sizes": [1, 2], "carrier": "post", "raw": {"a": 1}, "tags": ["x", "y"]}]'),
  ('[{}, {"n": null}, {"n": "x", "points": -1, "tags": []}]'),
  ('[]');

--# when a query collects the columns of JSON_TABLE()
--# then array_agg() and ARRAY() have elements of the declared type
SELECT i.id,
  (SELECT array_agg(j.n) FROM JSON_TABLE(i.payload, '$[*]' COLUMNS (n int PATH '$.n')) j) AS numbers,
  ARRAY(SELECT j.n FROM JSON_TABLE(i.payload, '$[*]' COLUMNS (n int PATH '$.n')) j) AS listed
FROM item i
--> { id: number; numbers: (number | null)[] | null; listed: (number | null)[] }

--# then only an EXISTS column with UNKNOWN ON ERROR has nullable elements
SELECT i.id, array_agg(j.pos) AS positions, array_agg(j.has_n) AS found, array_agg(j.count_n) AS counted,
  array_agg(j.strict_n) AS checked
FROM item i, JSON_TABLE(i.payload, '$[*]' COLUMNS (
  pos FOR ORDINALITY,
  has_n boolean EXISTS PATH '$.n',
  count_n int EXISTS PATH '$.n',
  strict_n boolean EXISTS PATH 'strict $.n' UNKNOWN ON ERROR
)) j
GROUP BY i.id
--> { id: number; positions: number[]; found: boolean[]; counted: number[]; checked: (boolean | null)[] }

--# when JSON is built from the columns of JSON_TABLE()
--# then the row, a column and an aggregate have the declared types
SELECT i.id, jsonb_agg(j) AS rows, jsonb_agg(j.n) AS numbers, jsonb_build_object('t', max(j.t)) AS last
FROM item i, JSON_TABLE(i.payload, '$[*]' COLUMNS (pos FOR ORDINALITY, n int PATH '$.n', t text PATH '$.t')) j
GROUP BY i.id
--> { id: number; rows: { pos: number; n: number | null; t: string | null }[]; numbers: (number | null)[]; last: { t: string | null } }

--# then each type has the form it takes in JSON
SELECT to_jsonb(j) AS line
FROM item i, JSON_TABLE(i.payload, '$[*]' COLUMNS (
  price numeric(10,2) PATH '$.price',
  code char(3) PATH '$.code',
  big bigint PATH '$.big',
  at date PATH '$.at',
  state item_state PATH '$.state',
  points score PATH '$.points',
  home place PATH '$.home',
  sizes int[] PATH '$.sizes',
  carrier shipping.carrier PATH '$.carrier',
  raw jsonb PATH '$.raw',
  tags text FORMAT JSON PATH '$.tags'
)) j
--> { line: { price: number | null; code: string | null; big: number | null; at: string | null; state: 'new' | 'sold' | null; points: number | null; home: { city: string | null; floor: number | null } | null; sizes: number[] | null; carrier: 'post' | 'courier' | null; raw: any; tags: string | null } }

--# then columns of a NESTED PATH are nullable, FOR ORDINALITY too
SELECT to_jsonb(j) AS line
FROM item i, JSON_TABLE(i.payload, '$[*]' COLUMNS (
  n int PATH '$.n',
  NESTED PATH '$.tags[*]' COLUMNS (tag_pos FOR ORDINALITY, tag text PATH '$')
)) j
--> { line: { n: number | null; tag_pos: number | null; tag: string | null } }

--# then a LEFT JOIN makes the row nullable
SELECT i.id, to_jsonb(j) AS line, to_jsonb(j.has_n) AS has_n
FROM item i LEFT JOIN JSON_TABLE(i.payload, '$[*]' COLUMNS (n int PATH '$.n', has_n boolean EXISTS PATH '$.n')) j ON true
--> { id: number; line: { n: number | null; has_n: boolean } | null; has_n: boolean | null }

--# when WHERE compares a column of JSON_TABLE()
--# then WHERE removes the null of that column, in JSON too
SELECT j.n, to_jsonb(j) AS line
FROM item i, JSON_TABLE(i.payload, '$[*]' COLUMNS (n int PATH '$.n', t text PATH '$.t')) j
WHERE j.n > 0
--> { n: number; line: { n: number; t: string | null } }
