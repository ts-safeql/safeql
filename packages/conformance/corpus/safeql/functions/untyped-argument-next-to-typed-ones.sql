--# setup
CREATE FUNCTION pick(date, date) RETURNS text LANGUAGE sql AS $$ SELECT 'date' $$;
CREATE FUNCTION pick(date, int) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;
CREATE FUNCTION mix(text, boolean, int) RETURNS text LANGUAGE sql AS $$ SELECT 'text' $$;
CREATE FUNCTION mix(boolean, text, int) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION mix(bigint, bigint, int) RETURNS int[] LANGUAGE sql AS $$ SELECT ARRAY[1] $$;
CREATE FUNCTION label(text) RETURNS text LANGUAGE sql AS $$ SELECT 'text' $$;
CREATE FUNCTION label(int) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;
CREATE TABLE item (day date NOT NULL);

--# when several operators or functions fit an untyped constant
--# then it is read as the type of the other argument
SELECT jsonb_build_object('days', i.day - '2020-01-01', 'picked', pick(i.day, NULL)) AS read FROM item i
--> { read: { days: number; picked: string | null } }

--# then all the untyped constants are read together
SELECT jsonb_build_object('mixed', mix('1', '1', 1)) AS read
--> { read: { mixed: number[] | null } }

--# then a COALESCE or GREATEST of untyped constants is text
SELECT jsonb_build_object('filled', label(COALESCE('1', '2')), 'most', label(greatest('1', '2'))) AS read
--> { read: { filled: string | null; most: string | null } }
