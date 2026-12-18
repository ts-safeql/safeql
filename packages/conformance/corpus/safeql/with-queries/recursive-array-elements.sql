--# when the first arm of a WITH RECURSIVE query returns an array with a NULL
--# then a 2D array keeps its dimensions and its nullable elements
WITH RECURSIVE t (grid, list) AS (
  SELECT ARRAY[[1, NULL]], ARRAY[1]
  UNION ALL
  SELECT grid, list FROM t WHERE false
)
SELECT grid, list FROM t
--> { grid: (number | null)[][]; list: number[] }

--# when the recursive arm adds a NULL to the array
--# then the elements are nullable
WITH RECURSIVE t (joined, appended, n) AS (
  SELECT ARRAY[1], ARRAY[1], 0
  UNION ALL
  SELECT array_cat(joined, ARRAY[NULL::int]), array_append(appended, NULL), n + 1
  FROM t
  WHERE n < 1
)
SELECT joined, appended FROM t
--> { joined: (number | null)[]; appended: (number | null)[] }

--# when the recursive arm appends a counter that is never NULL
--# then the elements are not nullable
WITH RECURSIVE t (list, n) AS (
  SELECT ARRAY[0], 0
  UNION ALL
  SELECT array_append(list, n + 1), n + 1 FROM t WHERE n < 2
)
SELECT list FROM t
--> { list: number[] }

--# when a NULL element reaches a column only on the second step
--# then the elements of both columns are nullable
WITH RECURSIVE t (late, early, n) AS (
  SELECT ARRAY[1], ARRAY[2], 0
  UNION ALL
  SELECT early, ARRAY[NULL::int], n + 1 FROM t WHERE n < 2
)
SELECT late, early FROM t
--> { late: (number | null)[]; early: (number | null)[] }

--# when an array function or ARRAY takes a NULL element on the second step
--# then the elements of every column are nullable
WITH RECURSIVE t (appended, joined, nested, early, n) AS (
  SELECT ARRAY[1], ARRAY[1], ARRAY[[1]], ARRAY[2], 0
  UNION ALL
  SELECT array_append(early, 3), array_cat(early, ARRAY[3]), ARRAY[early], ARRAY[NULL::int], n + 1
  FROM t
  WHERE n < 2
)
SELECT appended, joined, nested, early FROM t
--> { appended: (number | null)[]; joined: (number | null)[]; nested: (number | null)[][]; early: (number | null)[] }
