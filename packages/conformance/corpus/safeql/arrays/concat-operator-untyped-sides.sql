--# when || joins two arrays and the type of one is not known
--# then the elements are nullable, as the function it runs is not known
SELECT
  (SELECT ARRAY[NULL::int] UNION ALL SELECT ARRAY[1] LIMIT 1) || ARRAY[2] AS joined,
  CASE WHEN random() >= 0 THEN ARRAY[NULL::int] END || ARRAY[1] AS chosen
--> { joined: (number | null)[]; chosen: (number | null)[] }

--# when || adds a number to an array slice
--# then the elements are nullable, as the function it runs is not known
SELECT (ARRAY[NULL::int, 1])[1:1] || 2 AS appended
--> { appended: (number | null)[] | null }
--~ appended is never null: array_append() is never NULL
