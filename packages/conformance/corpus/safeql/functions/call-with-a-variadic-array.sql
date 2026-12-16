--# setup
CREATE FUNCTION pick(VARIADIC int[]) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;
CREATE FUNCTION pick(VARIADIC anyarray) RETURNS text LANGUAGE sql AS $$ SELECT 'any' $$;
CREATE FUNCTION get_first(VARIADIC anyarray) RETURNS anyelement LANGUAGE sql AS $$ SELECT $1[1] $$;

--# when a call passes its arguments as one VARIADIC array
--# then the function that takes that array type is called
SELECT jsonb_build_object('ints', pick(VARIADIC ARRAY[1, 2]), 'texts', pick(VARIADIC ARRAY['a'])) AS picked
--> { picked: { ints: number | null; texts: string | null } }

--# then a polymorphic function returns an element of the array
SELECT jsonb_build_object('array', get_first(VARIADIC ARRAY[1, 2]), 'list', get_first(1, 2)) AS firsts
--> { firsts: { array: number | null; list: number | null } }
