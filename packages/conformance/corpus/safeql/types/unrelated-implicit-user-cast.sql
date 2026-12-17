--# setup
CREATE TYPE shape AS (corners integer);
CREATE FUNCTION no_shape(text) RETURNS shape LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::shape $$;
CREATE CAST (text AS shape) WITH FUNCTION no_shape(text) AS IMPLICIT;
CREATE FUNCTION same_shape(shape, shape) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT true $$;
CREATE OPERATOR =~= (LEFTARG = shape, RIGHTARG = shape, FUNCTION = same_shape);

CREATE TABLE city (
  name text NOT NULL,
  code varchar(3) NOT NULL,
  nickname text,
  tags text[] NOT NULL
);

--# when text has an implicit user cast that the query does not use
--# then a text column compared in WHERE is non-null
SELECT nickname FROM city WHERE nickname = 'x'
--> { nickname: string }

--# then text operators are non-null
SELECT name = 'x' AS same, name || '!' AS loud, name LIKE 'a%' AS matched FROM city
--> { same: boolean; loud: string; matched: boolean }

--# then text functions are non-null
SELECT upper(name) AS upper, length(name) AS size, concat(name, 1) AS label FROM city
--> { upper: string; size: number; label: string }

--# then functions that take any type are non-null
SELECT to_jsonb(name) AS json, tags || name AS more, cardinality(tags) AS total FROM city
--> { json: string; more: string[]; total: number }

--# then text and varchar combined are non-null
SELECT CASE WHEN true THEN name ELSE code END AS either, COALESCE(nickname, code) AS known FROM city
--> { either: string; known: string }

--# when an operator takes the type of the user cast
--# then its result is nullable
SELECT name =~= 'x'::text AS same FROM city
--> { same: boolean | null }
--~ same is never null: same_shape() returns true
