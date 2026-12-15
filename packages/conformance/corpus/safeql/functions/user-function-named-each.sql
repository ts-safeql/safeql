--# setup
CREATE TYPE hstore AS (label text);
CREATE FUNCTION each(hstore, OUT key text, OUT value text) RETURNS SETOF record
  LANGUAGE sql AS $$ SELECT NULL::text, NULL::text $$;

--# when a user function named each() takes a user type named hstore
--# then its key is nullable, as it is not the extension's function
SELECT key, value FROM each(ROW('a')::hstore)
--> { key: string | null; value: string | null }
