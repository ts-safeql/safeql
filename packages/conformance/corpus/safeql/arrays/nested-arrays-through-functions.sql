--# when a built-in function returns the nested array it is given
--# then the result has the same dimensions
SELECT trim_array(pairs, 1) AS trimmed, array_replace(pairs, 1, 2) AS replaced
FROM (VALUES (ARRAY[[1, 2], [3, 4]])) AS v (pairs)
--> { trimmed: number[][]; replaced: number[][] | null }
--~ replaced is never null: array_replace() returns the array it is given

--# then NULLIF keeps the dimensions of its first array
SELECT NULLIF(ARRAY[[1, 2]], ARRAY[[3, 4]]) AS kept
--> { kept: number[][] | null }
--~ kept is never null: the arrays differ

--# when a function picks one of two arrays with different dimensions
--# then the result is typed as a flat array
SELECT array_larger(ARRAY[2], ARRAY[[1]]) AS larger
--> { larger: number[] | null }
--~ larger is never null: the function is strict and its arrays are not null

--# when an aggregate or window function picks a nested array
--# then the result has the same dimensions
SELECT max(pairs) AS largest, percentile_disc(0.5) WITHIN GROUP (ORDER BY pairs) AS middle
FROM (VALUES (ARRAY[[1, 2], [3, 4]])) AS v (pairs)
--> { largest: number[][]; middle: number[][] }

--# then a window function keeps them too
SELECT first_value(pairs) OVER () AS first
FROM (VALUES (ARRAY[[1, 2], [3, 4]])) AS v (pairs)
--> { first: number[][] }

--# then a slice keeps them too
SELECT first_value((ARRAY[[1, 2]])[1:1]) OVER () AS first
--> { first: number[][] | null }
--~ first is never null: a slice of a not-null array is an array
