--# setup

CREATE TABLE item (
  id integer PRIMARY KEY,
  title text NOT NULL
);

CREATE SCHEMA app;
CREATE FUNCTION app.to_jsonb(s item) RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT s.title $$;
CREATE FUNCTION app.json_build_object(key text, value integer) RETURNS integer
  LANGUAGE sql IMMUTABLE AS $$ SELECT value $$;

--# when a JSON constructor name is schema qualified
--# then app. names call the user functions and pg_catalog. the built-in
SELECT app.to_jsonb(s) AS label, app.json_build_object('n', s.id) AS n, pg_catalog.to_jsonb(s) AS row_json FROM item s
--> { label: string | null; n: number | null; row_json: { id: number; title: string } }
--~ label is never null: the user functions return the not-null title and id
--~ n is never null: the user functions return the not-null title and id
