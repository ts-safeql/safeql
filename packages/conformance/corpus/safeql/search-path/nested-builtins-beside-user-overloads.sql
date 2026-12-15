--# setup
CREATE FUNCTION public.ascii(b boolean) RETURNS integer LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::integer $$;
CREATE FUNCTION public.sqrt(b boolean) RETURNS double precision LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::double precision $$;

--# when user overloads of ascii() and sqrt() take a type no argument reaches
--# then the nested built-in calls stay non-null
SELECT sqrt(ascii('x'::varchar)) AS r
--> { r: number }
