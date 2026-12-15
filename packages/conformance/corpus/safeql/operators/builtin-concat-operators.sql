--# setup
CREATE TABLE member (
  first_name text NOT NULL,
  last_name text
);

CREATE FUNCTION int_concat(a integer, b integer) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$ SELECT a::text || b::text $$;
CREATE OPERATOR || (LEFTARG = integer, RIGHTARG = integer, FUNCTION = int_concat);

--# when built-in || is used while a user || exists for integers
--# then first_name || last_name is nullable and first_name || '!' is text
SELECT first_name || last_name AS both, first_name || '!' AS loud FROM member
--> { both: string | null; loud: string }
