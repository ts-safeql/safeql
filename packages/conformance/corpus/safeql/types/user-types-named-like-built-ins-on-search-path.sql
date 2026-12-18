--# setup
CREATE SCHEMA wrapped;
CREATE TYPE wrapped.int4 AS (v integer);
SET search_path = wrapped, pg_catalog, public;

CREATE TABLE member (
  id pg_catalog.int4 PRIMARY KEY,
  wrapped_id int4 NOT NULL
);

--# when a schema ahead of pg_catalog has a composite named int4
--# then an int4 column is that composite, which Postgres returns as text
SELECT wrapped_id FROM member
--> { wrapped_id: string }

--# then a cast to int4 is that composite too
SELECT '(5)'::int4 AS wrapped
--> { wrapped: string }

--# then jsonb_build_object() of that cast gives the composite's fields
SELECT jsonb_build_object('w', '(5)'::int4) AS j
--> { j: { w: { v: number | null } } }
