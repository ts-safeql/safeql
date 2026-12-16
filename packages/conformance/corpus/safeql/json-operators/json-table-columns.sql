--# min_version 170000

--# setup

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  address jsonb
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  attributes jsonb NOT NULL DEFAULT '{}',
  payload jsonb NOT NULL
);

CREATE TABLE request (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  notes json
);

INSERT INTO item (attributes, payload) VALUES ('{"color": null, "variants": [{}]}', '{"items": [{"qty": null}]}');

--# when JSON_TABLE() is read in FROM
--# then each column is nullable except FOR ORDINALITY
SELECT jt.*
FROM item p,
  JSON_TABLE(p.attributes, '$.variants[*]' COLUMNS (
    n FOR ORDINALITY,
    color text PATH '$.color',
    size int PATH '$.size',
    raw jsonb PATH '$'
  )) AS jt
--> { n: number; color: string | null; size: number | null; raw: any }

--# then an EXISTS column is boolean and a DEFAULT ON EMPTY column nullable
SELECT p.id, jt.color, jt.on_sale
FROM item p
CROSS JOIN JSON_TABLE(p.attributes, '$' COLUMNS (
  color text PATH '$.color' DEFAULT 'none' ON EMPTY,
  on_sale boolean EXISTS PATH '$.sale'
)) jt
--> { id: number; color: string | null; on_sale: boolean }

--# then a LEFT JOIN to JSON_TABLE() makes the street column nullable
SELECT c.id, jt.street
FROM member c
LEFT JOIN JSON_TABLE(c.address, '$.lines[*]' COLUMNS (street text PATH '$')) jt ON true
--> { id: number; street: string | null }

--# then columns inside and outside a NESTED PATH are nullable
SELECT jt.*
FROM request o,
  JSON_TABLE(o.notes, '$' COLUMNS (
    member text PATH '$.member',
    NESTED PATH '$.lines[*]' COLUMNS (line text PATH '$')
  )) jt
--> { member: string | null; line: string | null }

--# then sum() over a JSON_TABLE() column in a WITH query is a nullable string
WITH items AS (
  SELECT e.id, jt.qty
  FROM item e,
  JSON_TABLE(e.payload, '$.items[*]' COLUMNS (qty integer PATH '$.qty' DEFAULT 0 ON EMPTY)) AS jt
)
SELECT id, sum(qty) AS total FROM items GROUP BY id
--> { id: number; total: string | null }
