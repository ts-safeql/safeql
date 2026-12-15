--# when || adds a NULL to an array column of a VALUES list
--# then the elements are nullable
SELECT list || NULL::int AS appended FROM (VALUES (ARRAY[1]), (ARRAY[2])) AS v (list)
--> { appended: (number | null)[] }

--# when || adds a number to a VALUES column that is NULL in one row
--# then the array is never null
SELECT list || 3 AS appended FROM (VALUES (NULL::int[]), (ARRAY[1])) AS v (list)
--> { appended: number[] }

--# when || joins an array column of a set operation with a NULL in one arm
--# then the elements are nullable
SELECT ARRAY[1] || list AS joined
FROM (SELECT ARRAY[NULL::int] UNION ALL SELECT ARRAY[2]) AS s (list)
--> { joined: (number | null)[] }

--# when || adds a number to a set operation column that is NULL in one arm
--# then the array is never null
SELECT list || 3 AS appended FROM (SELECT ARRAY[1] UNION ALL SELECT NULL::int[]) AS s (list)
--> { appended: number[] }
