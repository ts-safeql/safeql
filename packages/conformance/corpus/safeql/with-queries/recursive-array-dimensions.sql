--# when the recursive arm wraps an array in one more dimension
--# then its rows differ in dimensions, so it falls back to one, as a UNION does
WITH RECURSIVE t (grid, list, n) AS (
  SELECT ARRAY[[1]], ARRAY[1], 0
  UNION ALL
  SELECT ARRAY[grid], ARRAY[list], n + 1 FROM t WHERE n < 1
)
SELECT grid, list FROM t
--> { grid: number[]; list: number[] }

--# when a column takes another column that gains a dimension on each step
--# then it falls back to one dimension too, though its first step keeps two
WITH RECURSIVE t (late, early, n) AS (
  SELECT ARRAY[[1]], ARRAY[[1]], 0
  UNION ALL
  SELECT early, ARRAY[early], n + 1 FROM t WHERE n < 2
)
SELECT late, early FROM t
--> { late: number[]; early: number[] }

--# when the recursive arm joins a 2D array to the column
--# then the column stays 2D
WITH RECURSIVE t (grid, list, n) AS (
  SELECT ARRAY[[1]], ARRAY[1], 0
  UNION ALL
  SELECT grid || ARRAY[[n]], list, n + 1 FROM t WHERE n < 1
)
SELECT grid, list FROM t
--> { grid: number[][]; list: number[] }
