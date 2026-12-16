--# when a constant key is cast to a shorter varchar
--# then the value is nullable, as the cast cuts the key
SELECT '{"ab": 1}'::jsonb ->> 'ab'::varchar(1) AS value
--> { value: string | null }

--# when a constant path is cast to text[]
--# then a path that leads to a value is never null
SELECT '{"a": {"b": 1}}'::jsonb #>> '{a,b}'::text[] AS value
--> { value: string }

--# then a no-break space stays part of the key, so the path misses
SELECT '{"a": 1}'::jsonb #>> U&'{a\00A0}'::text[] AS value
--> { value: string | null }

--# when a decimal is cast to text and used as a key
--# then the value is nullable, as the text keeps the trailing zero
SELECT '{"1.5": 1}'::jsonb ->> 1.50::text AS value
--> { value: string | null }
