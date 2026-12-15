--# options {"arrayElements":"strict"}

--# setup
CREATE TYPE pair AS (f1 int[]);

--# when an array field of a row in an array is sliced
--# then the elements are those of the field, not of the row array
SELECT (ARRAY[ROW(ARRAY[NULL::int])::pair])[1].f1[1:1] AS head
--> { head: (number | null)[] | null }
--~ head is never null: a slice of a not-null array is an array, empty past its end
