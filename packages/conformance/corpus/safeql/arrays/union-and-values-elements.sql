--# when ARRAY() wraps a UNION ALL of arrays and only the right one holds a NULL
--# then it is a 2D array of nullable numbers
SELECT ARRAY(SELECT ARRAY[1, 2] UNION ALL SELECT ARRAY[3, NULL]) AS grid, ARRAY(SELECT 1 UNION ALL SELECT 2) AS list
--> { grid: (number | null)[][]; list: number[] }

--# when ARRAY() wraps three UNION ALL arms and only the first holds a NULL
--# then it is a 2D array of nullable numbers
SELECT ARRAY(SELECT ARRAY[NULL, 1] UNION ALL SELECT ARRAY[2, 3] UNION ALL SELECT ARRAY[4, 5]) AS grid, ARRAY(VALUES (1)) AS list
--> { grid: (number | null)[][]; list: number[] }

--# when ARRAY() wraps VALUES of arrays and only the second row holds a NULL
--# then it is a 2D array of nullable numbers
SELECT ARRAY(VALUES (ARRAY[1, 2]), (ARRAY[NULL, 3])) AS grid, ARRAY(VALUES (1), (2)) AS list
--> { grid: (number | null)[][]; list: number[] }

--# when a UNION ALL returns arrays and only the right one holds a NULL
--# then it is an array of nullable numbers
SELECT ARRAY[1, 2] AS list UNION ALL SELECT ARRAY[3, NULL]
--> { list: (number | null)[] }
