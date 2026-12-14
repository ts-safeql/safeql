--# when an untyped constant shares an SQL type with other values
--# then ARRAY[] gives it the type of the other elements
SELECT to_json(ARRAY['1', 2]) AS numbers, to_json(ARRAY['t', true]) AS flags, to_json(ARRAY['a', 'b'::text]) AS texts
--> { numbers: number[]; flags: boolean[]; texts: ('a' | 'b')[] }

--# then text next to jsonb is parsed, so its shape is any
SELECT to_json(ARRAY[jsonb_build_object('x', 1), '{"y": 1}']) AS parsed
--> { parsed: any[] }

--# then VALUES and UNION give it the type of the other rows
SELECT to_json(v.n) AS from_values, to_json(u.n) AS from_union
FROM (VALUES ('1'), (2)) v(n), (SELECT '1' AS n UNION SELECT 2) u
--> { from_values: number; from_union: number }

--# then json_build_array() keeps it as text
SELECT json_build_array('1', 2) AS mixed
--> { mixed: ('1' | number)[] }

--# then CASE and COALESCE give it the type of the other results
SELECT
  to_json(CASE WHEN true THEN '1' ELSE 2 END) AS from_case,
  to_json(COALESCE('1', 2)) AS from_coalesce,
  to_json(CASE WHEN true THEN '{"a": 1}' ELSE jsonb_build_object('b', 1) END) AS parsed
--> { from_case: number; from_coalesce: number; parsed: any }
