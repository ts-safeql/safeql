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
--# then JSON_SERIALIZE() is a non-null string and any with RETURNING bytea
SELECT JSON_SERIALIZE(p.attributes) AS attrs, JSON_SERIALIZE(o.notes RETURNING bytea) AS notes
FROM item p
CROSS JOIN request o
--> { attrs: string; notes: any }
