--# min_version 170000

--# setup

CREATE DOMAIN price AS numeric(10, 2) CHECK (VALUE >= 0);

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text,
  address jsonb,
  signed_up timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  price price NOT NULL,
  attributes jsonb NOT NULL DEFAULT '{}'
);

CREATE TABLE request (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  notes json
);

INSERT INTO item (price, attributes) VALUES (10, '{"size": null}');

--# when a SQL/JSON query function is called
--# then JSON() of text is any
SELECT JSON(c.name) AS j
FROM member c
WHERE c.name LIKE '{%'
--> { j: any }

--# then JSON_SCALAR() is any
SELECT JSON_SCALAR(p.price) AS price, JSON_SCALAR(c.signed_up) AS signed_up, JSON_SCALAR(c.name) AS name
FROM item p
CROSS JOIN member c
--> { price: any; signed_up: any; name: any }

--# then JSON_SERIALIZE() is a non-null string and any with RETURNING bytea
SELECT JSON_SERIALIZE(p.attributes) AS attrs, JSON_SERIALIZE(o.notes RETURNING bytea) AS notes
FROM item p
CROSS JOIN request o
--> { attrs: string; notes: any }

--# then JSON_VALUE() is a nullable string by default
SELECT p.id, JSON_VALUE(p.attributes, '$.color') AS color
FROM item p
--> { id: number; color: string | null }

--# then JSON_VALUE() RETURNING int with a DEFAULT is a nullable number
SELECT p.id, JSON_VALUE(p.attributes, '$.size' RETURNING int DEFAULT 0 ON EMPTY) AS size
FROM item p
--> { id: number; size: number | null }

--# then JSON_VALUE() with ERROR ON EMPTY on a nullable column is nullable
SELECT JSON_VALUE(c.address, '$.zip' RETURNING text ERROR ON EMPTY ERROR ON ERROR) AS zip
FROM member c
--> { zip: string | null }

--# then JSON_QUERY() WITH WRAPPER is any
SELECT JSON_QUERY(p.attributes, '$.tags[*]' WITH WRAPPER) AS tags
FROM item p
--> { tags: any }

--# then JSON_QUERY() RETURNING text OMIT QUOTES is a nullable string
SELECT JSON_QUERY(c.address, '$.city' RETURNING text OMIT QUOTES) AS city
FROM member c
--> { city: string | null }

--# then JSON_EXISTS() is a nullable boolean
SELECT p.id, JSON_EXISTS(p.attributes, '$.color') AS has_color
FROM item p
--> { id: number; has_color: boolean | null }
--~ has_color is never null: JSON_EXISTS() of a not-null document is true or false, and FALSE ON ERROR is the default

--# then JSON_EXISTS() with PASSING is a nullable boolean
SELECT p.id, JSON_EXISTS(p.attributes, '$.size ? (@ > $min)' PASSING 10 AS min) AS big
FROM item p
--> { id: number; big: boolean | null }
--~ big is never null: JSON_EXISTS() of a not-null document is true or false, and FALSE ON ERROR is the default

--# then JSON_VALUE() inside jsonb_build_object() is a nullable field
SELECT jsonb_build_object('color', JSON_VALUE(p.attributes, '$.color'), 'id', p.id) AS j
FROM item p
--> { j: { color: string | null; id: number } }
