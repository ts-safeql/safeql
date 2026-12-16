--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL
);
CREATE TABLE item (
  id integer PRIMARY KEY,
  title text NOT NULL
);
CREATE SCHEMA app;
CREATE FUNCTION app.to_jsonb(s item) RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT s.title $$;
CREATE FUNCTION app.json_build_object(key text, value integer) RETURNS integer
  LANGUAGE sql IMMUTABLE AS $$ SELECT value $$;
SET search_path = app, pg_catalog, public;

--# when a user schema comes before pg_catalog on the search_path
--# then to_jsonb() calls the user function
SELECT to_jsonb(s) AS label FROM item s
--> { label: string | null }
--~ label is never null: the user function returns the not-null title

--# then json_build_object() with an exact user overload calls the user function
SELECT json_build_object('n', s.id) AS n FROM item s
--> { n: number | null }
--~ n is never null: the user function returns the not-null id

--# then a call that matches no user overload calls the built-in
SELECT to_jsonb(t) AS j, json_build_object('n', t.name) AS o FROM team t
--> { j: { id: number; name: string }; o: { n: string } }
