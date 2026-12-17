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

--# when the array is built by a subquery
--# then each field can be null, and the row number can not
SELECT s.width, s.unit, s.position FROM unnest(ARRAY(SELECT unnest(p.sizes) FROM parcel p)) WITH ORDINALITY AS s (width, unit, position)
--> { width: number | null; unit: string | null; position: string }

--# then a second array follows the fields, before the row number
SELECT s.unit, s.score, s.position FROM unnest(ARRAY(SELECT unnest(p.sizes) FROM parcel p), ARRAY[7]) WITH ORDINALITY AS s (width, unit, score, position)
--> { unit: string | null; score: number | null; position: string }

--# then array_agg() of the composite values gives the same fields
SELECT s.unit, s.position FROM unnest((SELECT array_agg(v) FROM (SELECT unnest(p.sizes) AS v FROM parcel p) x)) WITH ORDINALITY AS s (width, unit, position)
--> { unit: string | null; position: string }

--# then an array of another type keeps one non-null column
SELECT s.id, s.position FROM unnest(ARRAY(SELECT p.id FROM parcel p)) WITH ORDINALITY AS s (id, position)
--> { id: number; position: string }

--# then whole rows of another unnest() leave every column nullable
SELECT s.unit, s.position FROM parcel p, unnest(ARRAY(SELECT x FROM unnest(p.sizes) x)) WITH ORDINALITY AS s (width, unit, position)
--> { unit: string | null; position: string | null }
--~ position is never null: the engine does not read the type of a function's whole row

--# when the array is written with elements of several types
--# then the row number can not be null
SELECT s.value, s.position FROM unnest(ARRAY[coalesce(NULL::int, 1), 2.5]) WITH ORDINALITY AS s (value, position)
--> { value: string; position: string }
