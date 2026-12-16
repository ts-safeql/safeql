--# setup
CREATE FUNCTION pick(anyelement, anyelement) RETURNS text LANGUAGE sql AS $$ SELECT 'same' $$;
CREATE FUNCTION pick(numeric, numeric) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;
CREATE FUNCTION get_second(int4range, anyrange) RETURNS anyrange LANGUAGE sql AS $$ SELECT $2 $$;
CREATE TABLE booking (seats int4range NOT NULL, days daterange NOT NULL);

--# when a function has polymorphic arguments
--# then every anyelement argument needs the same type
SELECT jsonb_build_object('mixed', pick(1, 2::bigint), 'same', pick('a'::text, 'b')) AS picked
--> { picked: { mixed: number | null; same: string | null } }

--# then an anyrange result has the type of the anyrange argument
SELECT jsonb_build_object('until', upper(get_second(b.seats, b.days))) AS stay FROM booking b
--> { stay: { until: string | null } }
