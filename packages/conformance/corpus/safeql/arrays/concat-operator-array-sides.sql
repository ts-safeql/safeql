--# when || joins two arrays that can both be NULL
--# then a subquery or _int4 cast counts as an array, and the result can be NULL
SELECT
  (SELECT NULL::int[]) || NULL::int[] AS queried,
  NULL::int[] || (SELECT NULL::int[]) AS reversed,
  NULL::_int4 || NULL::int[] AS named,
  (SELECT 1) || NULL::int[] AS prepended
--> { queried: number[] | null; reversed: number[] | null; named: number[] | null; prepended: number[] }

--# when || joins an array that is never NULL with a CASE that can be NULL
--# then the result is never NULL
SELECT ARRAY[1] || CASE WHEN random() < 0 THEN ARRAY[2] END AS joined
--> { joined: (number | null)[] }
