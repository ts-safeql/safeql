--# setup
CREATE TYPE size AS (width integer, unit text);

CREATE DOMAIN parcel_size AS size;

CREATE TABLE parcel (
  id integer PRIMARY KEY,
  sizes size[] NOT NULL,
  checked_sizes parcel_size[] NOT NULL,
  scores integer[] NOT NULL
);

INSERT INTO parcel VALUES (
  1,
  ARRAY[ROW(NULL, NULL)::size, ROW(2, 'cm')::size],
  ARRAY[ROW(NULL, NULL)::parcel_size, ROW(2, 'cm')::parcel_size],
  ARRAY[7]
);

--# when unnest() in FROM reads an array of a composite type
--# then each field can be null, and the row number can not
SELECT s.width, s.unit, s.position FROM parcel p, unnest(p.sizes) WITH ORDINALITY AS s (width, unit, position)
--> { width: number | null; unit: string | null; position: string }

--# then the fields keep their names with a table alias alone
SELECT s.* FROM parcel p, unnest(p.sizes) AS s
--> { width: number | null; unit: string | null }

--# then a domain over the composite type gives the same nullable fields
SELECT s.width, s.position FROM parcel p, unnest(p.checked_sizes) WITH ORDINALITY AS s (width, unit, position)
--> { width: number | null; position: string }

--# then a second array follows the fields, before the row number
SELECT s.unit, s.score, s.position FROM parcel p, unnest(p.sizes, p.scores) WITH ORDINALITY AS s (width, unit, score, position)
--> { unit: string | null; score: number | null; position: string }

--# then ROWS FROM with unnest() gives the same columns
SELECT s.width, s.n, s.position FROM parcel p, ROWS FROM (unnest(p.sizes), generate_series(1, 3)) WITH ORDINALITY AS s (width, unit, n, position)
--> { width: number | null; n: number | null; position: string }
