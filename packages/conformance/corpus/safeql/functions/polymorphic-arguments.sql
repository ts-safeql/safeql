--# setup
CREATE FUNCTION pick(anyelement, anyelement) RETURNS text LANGUAGE sql AS $$ SELECT 'same' $$;
CREATE FUNCTION pick(numeric, numeric) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;
CREATE FUNCTION get_second(int4range, anyrange) RETURNS anyrange LANGUAGE sql AS $$ SELECT $2 $$;
CREATE FUNCTION describe(integer) RETURNS text LANGUAGE sql AS $$ SELECT 'integer' $$;
CREATE FUNCTION describe(bigint) RETURNS text LANGUAGE sql AS $$ SELECT NULL $$;
CREATE FUNCTION describe_first(anycompatible, anycompatible) RETURNS text LANGUAGE sql AS $$ SELECT describe($1) $$;
CREATE TABLE booking (seats int4range NOT NULL, days daterange NOT NULL);

--# when a function has polymorphic arguments
--# then every anyelement argument needs the same type
SELECT jsonb_build_object('mixed', pick(1, 2::bigint), 'same', pick('a'::text, 'b')) AS picked
--> { picked: { mixed: number; same: string } }

--# then an anyrange result has the type of the anyrange argument
SELECT jsonb_build_object('until', upper(get_second(b.seats, b.days))) AS stay FROM booking b
--> { stay: { until: string | null } }

--# then anycompatible arguments reach the body converted to their shared type
SELECT describe_first(1, 2::bigint) AS described
--> { described: string | null }
