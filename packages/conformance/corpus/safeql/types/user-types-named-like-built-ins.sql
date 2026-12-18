--# setup
CREATE SCHEMA wrapped;
CREATE SCHEMA ranged;
CREATE TYPE wrapped.int4 AS (v integer);
CREATE TYPE wrapped.bool AS (v integer);
CREATE TYPE wrapped.timestamptz AS (v integer);
CREATE TYPE wrapped.text AS (v integer);
CREATE TYPE ranged.int4 AS RANGE (subtype = integer);
CREATE TYPE ranged.bool AS RANGE (subtype = integer);

CREATE TABLE member (
  id integer PRIMARY KEY,
  wrapped_id wrapped.int4 NOT NULL,
  wrapped_flag wrapped.bool NOT NULL,
  wrapped_at wrapped.timestamptz NOT NULL,
  id_range ranged.int4 NOT NULL,
  flag_range ranged.bool NOT NULL
);

--# when a composite in another schema is named like a built-in type
--# then the column is a string, as Postgres returns the composite as text
SELECT wrapped_id, wrapped_flag, wrapped_at FROM member
--> { wrapped_id: string; wrapped_flag: string; wrapped_at: string }

--# then a constant cast to it is a string, not the text written in the cast
SELECT '( 5 )'::wrapped.text AS a, '(5)'::wrapped.int4 AS b
--> { a: string; b: string }

--# when a range in another schema is named like a built-in type
--# then the column is a string, as Postgres returns the range as text
SELECT id_range, flag_range, '[1,2)'::ranged.int4 AS literal FROM member
--> { id_range: string; flag_range: string; literal: string }

--# then the range inside jsonb_build_object() is a string
SELECT jsonb_build_object('ids', id_range, 'flags', flag_range) AS j FROM member
--> { j: { ids: string; flags: string } }
