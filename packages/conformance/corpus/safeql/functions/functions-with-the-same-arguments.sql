--# setup
CREATE SCHEMA tools;
SET search_path = public, tools;

CREATE FUNCTION score(VARIADIC int[]) RETURNS text LANGUAGE sql AS $$ SELECT 'many' $$;
CREATE FUNCTION score(int) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;

CREATE FUNCTION tools.label(bigint) RETURNS text LANGUAGE sql AS $$ SELECT 'tools' $$;
CREATE FUNCTION public.label(bigint) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;

CREATE FUNCTION to_jsonb(anyelement) RETURNS jsonb LANGUAGE sql AS $$ SELECT '1'::jsonb $$;
CREATE TABLE item (id int NOT NULL);

--# when two functions take the same arguments
--# then the one without VARIADIC is called
SELECT jsonb_build_object('one', score(1), 'small', score(1::smallint), 'many', score(1, 2)) AS scores
--> { scores: { one: number | null; small: number | null; many: string | null } }

--# then the one earlier on the search path is called
SELECT jsonb_build_object('exact', label(1::bigint), 'cast', label(1), 'named', tools.label(1)) AS labels
--> { labels: { exact: number | null; cast: number | null; named: string | null } }

--# then the built-in one is called before a user function
SELECT to_jsonb(i) AS j FROM item i
--> { j: { id: number } }
