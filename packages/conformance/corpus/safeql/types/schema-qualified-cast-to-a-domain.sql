--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL
);

INSERT INTO member VALUES (1, 'Ada');

CREATE DOMAIN public.text AS pg_catalog.text;

CREATE FUNCTION public.lower(t public.text) RETURNS pg_catalog.text
  LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::pg_catalog.text $$;

--# when a cast names a domain by its schema and a built-in type has the same name
--# then lower() of the cast is the user function and is nullable
SELECT lower(first_name::public.text) AS shout FROM member
--> { shout: string | null }
