--# when || joins an array column of a WITH query
--# then the column is read as the array it is defined as
WITH t AS (
  SELECT ARRAY[NULL::int] AS nulls, NULL::int[] AS gone
)
SELECT nulls || ARRAY[1] AS joined, gone || gone AS doubled, gone || 1 AS appended FROM t
--> { joined: (number | null)[]; doubled: number[] | null; appended: number[] }

--# when || joins an array column of a VALUES list
--# then the NULL in its row reaches the elements
SELECT ARRAY[1] || list AS joined FROM (VALUES (ARRAY[NULL::int])) AS v (list)
--> { joined: (number | null)[] }
