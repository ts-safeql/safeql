--# options {"arrayElements":"strict"}

--# setup
CREATE TYPE pair AS (f1 int[]);
CREATE DOMAIN int_list AS int[];

--# when an array field of a row in an array is sliced
--# then the elements are those of the field, not of the row array
SELECT (ARRAY[ROW(ARRAY[NULL::int])::pair])[1].f1[1:1] AS head
--> { head: (number | null)[] | null }
--~ head is never null: a slice of a not-null array is an array, empty past its end

--# when a subscript reads one array out of an array of arrays
--# then the elements are nullable
SELECT (ARRAY[ARRAY[NULL::int]::int_list])[1] AS ids
--> { ids: (number | null)[] | null }
--~ ids is never null: the subscript is inside the array
