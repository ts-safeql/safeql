--# setup
CREATE SCHEMA wrapped;
CREATE SCHEMA strict;
CREATE TYPE wrapped.int4 AS (v integer);
CREATE DOMAIN strict.int4 AS integer NOT NULL;

CREATE FUNCTION wrapped.wrap(integer) RETURNS wrapped.int4
LANGUAGE sql IMMUTABLE AS 'SELECT ROW($1)::wrapped.int4';

CREATE FUNCTION wrapped.unwrap(wrapped.int4) RETURNS integer
LANGUAGE sql IMMUTABLE AS 'SELECT 0';

CREATE CAST (integer AS wrapped.int4) WITH FUNCTION wrapped.wrap(integer);
CREATE CAST (wrapped.int4 AS integer) WITH FUNCTION wrapped.unwrap(wrapped.int4);

CREATE FUNCTION wrapped.to_list(integer) RETURNS integer[]
LANGUAGE sql IMMUTABLE AS 'SELECT ARRAY[$1]';

CREATE FUNCTION wrapped.to_zero(integer[]) RETURNS integer
LANGUAGE sql IMMUTABLE AS 'SELECT 0';

CREATE CAST (integer AS integer[]) WITH FUNCTION wrapped.to_list(integer);
CREATE CAST (integer[] AS integer) WITH FUNCTION wrapped.to_zero(integer[]);

CREATE TABLE member (
  id integer PRIMARY KEY,
  is_active boolean NOT NULL
);

--# when a count() guard casts its bound through a user type named int4
--# then bool_and() is nullable, as the user cast can change the number
SELECT count(*) >= (1::wrapped.int4)::strict.int4 AND bool_and(m.is_active) AS active
FROM member m
--> { active: boolean | null }

--# when a LIMIT under an aggregate is cast through a user type named int4
--# then max() is nullable, as the user cast can turn the limit into zero
SELECT max('a') AS largest FROM (SELECT 1 LIMIT (1::wrapped.int4)::integer) one
--> { largest: string | null }

--# when a LIMIT under an aggregate is cast through an integer array and back
--# then max() is nullable, as a user cast between them can change the number
SELECT max('a') AS largest FROM (SELECT 1 LIMIT (1::integer[])::integer) one
--> { largest: string | null }
