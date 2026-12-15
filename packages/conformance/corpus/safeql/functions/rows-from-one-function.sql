--# when ROWS FROM lists one function
--# then its column is found by the function's name and is never null
SELECT generate_series FROM ROWS FROM (generate_series(1, 3))
--> { generate_series: number }

--# then the function's name also names the relation
SELECT generate_series.generate_series AS n FROM ROWS FROM (generate_series(1, 3))
--> { n: number }

--# then the ordinality column is found beside it
SELECT generate_series, ordinality FROM ROWS FROM (generate_series(1, 3)) WITH ORDINALITY
--> { generate_series: number; ordinality: string }

--# when ROWS FROM lists two functions without an alias
--# then each column is found by its function's name and is nullable
SELECT generate_series, unnest FROM ROWS FROM (generate_series(1, 3), unnest(ARRAY['x']))
--> { generate_series: number | null; unnest: string | null }
--~ generate_series is never null: generate_series(1, 3) is the longer set, so only unnest is padded
