--# setup
CREATE DOMAIN int_list AS int[];

--# when an array is cast to _int4, the catalog name of int[]
--# then its NULL elements and its dimensions are kept
SELECT ARRAY[NULL::int]::_int4 AS list, ARRAY[[1], [2]]::_int4 AS grid, '{{1}}'::_int4 AS parsed
--> { list: (number | null)[]; grid: number[][]; parsed: number[][] }

--# when an array is cast to a domain over int[]
--# then its NULL elements and its dimensions are kept
SELECT ARRAY[[1, NULL]]::int_list AS grid, ARRAY[1]::int_list AS list
--> { grid: (number | null)[][]; list: number[] }
