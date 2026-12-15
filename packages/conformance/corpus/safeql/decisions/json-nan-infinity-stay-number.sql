-- Floats and numerics inside JSON are typed number, even though they can be NaN or infinite.
--
-- Postgres writes those values into JSON as the strings "NaN", "Infinity" and "-Infinity". They are rare,
-- and typing every float inside JSON as number | string for them isn't worth it.

--# when NaN and infinite floats and numerics are converted to JSON
--# then each of these values inside JSON is typed number
SELECT to_jsonb('NaN'::numeric) AS nan_numeric, to_jsonb('Infinity'::double precision) AS inf_float, json_build_object('n', 'NaN'::float8, 'i', '-Infinity'::real) AS special
--> { nan_numeric: number; inf_float: number; special: { n: number; i: number } }
