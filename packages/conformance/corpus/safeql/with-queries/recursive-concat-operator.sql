--# when the recursive arm adds a NULL to an array with ||
--# then the elements are nullable
WITH RECURSIVE t (appended, joined, n) AS (
  SELECT ARRAY[1], ARRAY[2], 0
  UNION ALL
  SELECT appended || NULL::int, ARRAY[NULL::int] || joined, n + 1 FROM t WHERE n < 1
)
SELECT appended, joined FROM t
--> { appended: (number | null)[]; joined: (number | null)[] }

--# when || adds a NULL to an array column of a WITH RECURSIVE query
--# then the column is read as the array its first arm returns
WITH RECURSIVE t (list, n) AS (
  SELECT ARRAY[1], 0
  UNION ALL
  SELECT list, n + 1 FROM t WHERE n < 1
)
SELECT list || NULL::int AS appended FROM t
--> { appended: (number | null)[] }
