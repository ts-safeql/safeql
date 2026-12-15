--# when a NULL moves one column further on every step of a WITH RECURSIVE query
--# then b, c, d and e are nullable and a, which no step changes, is not
WITH RECURSIVE r (a, b, c, d, e) AS (
  SELECT 1, 1, 1, 1, NULL::integer
  UNION
  SELECT a, c, d, e, e FROM r
)
SELECT a, b, c, d, e FROM r
--> { a: number; b: number | null; c: number | null; d: number | null; e: number | null }
