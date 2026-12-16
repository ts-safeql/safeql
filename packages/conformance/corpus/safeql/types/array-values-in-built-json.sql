--# when JSON is built from an array
--# then elements that can be NULL are nullable, as outside JSON
SELECT
  to_json(ARRAY[1] || NULL::int) AS appended,
  to_json('{1,NULL}'::int[]) AS constant,
  jsonb_build_object('match', regexp_match('a', '(a)|(b)')) AS built
--> { appended: (number | null)[]; constant: (number | null)[]; built: { match: (string | null)[] | null } }

--# then each dimension is one more array, as outside JSON
SELECT
  to_json('{{1,2},{3,4}}'::int[]) AS constant,
  to_json(ARRAY[[1]] || ARRAY[[2]]) AS joined,
  to_json(array_fill(1, ARRAY[2, 2])) AS filled,
  array_fill(1, ARRAY[2, 2]) AS plain
--> { constant: number[][]; joined: number[][]; filled: number[][]; plain: number[][] }

--# then an array whose dimensions cannot be known has no shape
SELECT to_json(ARRAY[array_fill(1, '{2}'::int[])]::int[]) AS grid
--> { grid: any }
