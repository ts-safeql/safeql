--# when an array literal starts with explicit bounds
--# then the bounds do not hide its dimensions or its NULL
SELECT '[1:2][1:2]={{1,2},{3,4}}'::int[] AS grid, '[0:1]={1,NULL}'::int[] AS list
--> { grid: number[][]; list: (number | null)[] }

--# when the bounds of an array literal have spaces around them
--# then the spaces do not hide its dimensions or its NULL
SELECT ' [1:2] [1:1] = {{1},{2}}'::int[] AS grid, ' [1:2] = {1,NULL}'::int[] AS list
--> { grid: number[][]; list: (number | null)[] }

--# when an array literal holds a quoted element with an equals sign
--# then the element is not read as bounds
SELECT '{"a=b",NULL}'::text[] AS list
--> { list: (string | null)[] }
