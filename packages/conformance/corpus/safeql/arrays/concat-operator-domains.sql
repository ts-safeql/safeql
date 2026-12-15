--# setup
CREATE DOMAIN int_list AS int[];

--# when || joins arrays and one side is typed by a domain over int[]
--# then two NULL arrays give NULL, and an appended number never does
SELECT NULL::int[] || NULL::int_list AS joined, NULL::int_list || 1 AS appended
--> { joined: number[] | null; appended: number[] }

--# when an array typed by a domain over int[] has a NULL element
--# then || and array_append() keep it as an element
SELECT ARRAY[1] || ARRAY[NULL::int]::int_list AS joined, array_append(ARRAY[NULL::int]::int_list, 1) AS appended
--> { joined: (number | null)[]; appended: (number | null)[] }
