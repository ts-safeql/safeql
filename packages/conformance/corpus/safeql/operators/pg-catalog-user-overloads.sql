--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  tags text[] NOT NULL,
  team_id integer NOT NULL REFERENCES team (id)
);

CREATE FUNCTION pg_catalog.cardinality(a text[]) RETURNS integer
  LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::integer $$;

CREATE FUNCTION pg_catalog.text_array_append_nothing(a text[], b text) RETURNS text[]
  LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::text[] $$;
CREATE OPERATOR pg_catalog.|| (LEFTARG = text[], RIGHTARG = text, FUNCTION = pg_catalog.text_array_append_nothing);

CREATE FUNCTION pg_catalog.md5(integer) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::text $$;

CREATE FUNCTION pg_catalog.to_jsonb(pg_catalog.pg_constraint) RETURNS jsonb
  LANGUAGE sql STABLE AS $$ SELECT '{"conenforced": false}'::jsonb $$;

--# when a user function or operator in pg_catalog takes text[] exactly
--# then the user cardinality() is nullable and the built-in one is a number
SELECT cardinality(tags) AS n, cardinality(ARRAY[id]) AS builtin_n FROM member
--> { n: number | null; builtin_n: number }

--# then the user || on text[] is nullable and the built-in || is an array
SELECT tags || first_name AS more, ARRAY[id] || id AS builtin_more FROM member
--> { more: string[] | null; builtin_more: number[] }

--# when a user function in pg_catalog is a closer match than a built-in
--# then the user md5() is nullable and the built-in one is a string
SELECT md5(id) AS of_id, md5(first_name) AS of_name FROM member
--> { of_id: string | null; of_name: string }

--# then a user to_jsonb() of a catalog row leaves foreign keys as they are
SELECT m.first_name, t.name FROM member m LEFT JOIN team t ON t.id = m.team_id
--> { first_name: string; name: string }
