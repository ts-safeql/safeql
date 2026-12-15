--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  tags text[] NOT NULL
);

CREATE FUNCTION pg_catalog.cardinality(a text[]) RETURNS integer
  LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::integer $$;

CREATE FUNCTION pg_catalog.text_array_append_nothing(a text[], b text) RETURNS text[]
  LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::text[] $$;
CREATE OPERATOR pg_catalog.|| (LEFTARG = text[], RIGHTARG = text, FUNCTION = pg_catalog.text_array_append_nothing);

--# when a user function or operator in pg_catalog takes text[] exactly
--# then the user cardinality() is nullable and the built-in one is a number
SELECT cardinality(tags) AS n, cardinality(ARRAY[id]) AS builtin_n FROM member
--> { n: number | null; builtin_n: number }

--# then the user || on text[] is nullable and the built-in || is an array
SELECT tags || first_name AS more, ARRAY[id] || id AS builtin_more FROM member
--> { more: string[] | null; builtin_more: number[] }
