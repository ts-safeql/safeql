--# setup
CREATE FUNCTION int_to_text_or_null(value int) RETURNS text LANGUAGE sql AS 'SELECT NULL::text';

CREATE CAST (int AS text) WITH FUNCTION int_to_text_or_null(int);

--# when a constant key is cast by a user-defined cast
--# then the value is nullable, as the cast can return NULL
SELECT '{"1": 1}'::jsonb ->> 1::text AS value
--> { value: string | null }

--# then a string constant still reads as text
SELECT '{"1": 1}'::jsonb ->> '1'::text AS value
--> { value: string }
