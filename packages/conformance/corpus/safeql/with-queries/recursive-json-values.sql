--# setup
CREATE TABLE item (id int PRIMARY KEY, title text NOT NULL);

--# when each step of a WITH RECURSIVE query can hold another kind of JSON
--# then the column has no shape, though its first row is a number
WITH RECURSIVE t (value, n) AS (
  SELECT to_jsonb(1), 1
  UNION ALL
  SELECT to_jsonb('x'::text), n + 1 FROM t WHERE n < 2
)
SELECT value, json_agg(t) OVER () AS rows FROM t
--> { value: any; rows: { value: any; n: number }[] }

--# then the elements of a jsonb array have no shape either
WITH RECURSIVE t (list, n) AS (
  SELECT ARRAY[to_jsonb(1)], 1
  UNION ALL
  SELECT list || to_jsonb('x'::text), n + 1 FROM t WHERE n < 2
)
SELECT list, to_json(list) AS built FROM t
--> { list: any[]; built: any }

--# when a WITH RECURSIVE query starts from a list of numbers
--# then JSON built from a UNION keeps the column type
WITH RECURSIVE t (value, n) AS (
  SELECT u.id, 1 FROM (SELECT id FROM item UNION ALL SELECT 2) u
  UNION ALL
  SELECT value + 1, n + 1 FROM t WHERE n < 2
)
SELECT to_json(value) AS built FROM t
--> { built: number }

--# then JSON built from unnest() keeps the element type
WITH RECURSIVE t (value, n) AS (
  SELECT u.id, 1 FROM unnest(ARRAY[1, 2]) AS u (id)
  UNION ALL
  SELECT value + 1, n + 1 FROM t WHERE n < 2
)
SELECT to_json(value) AS built FROM t
--> { built: number }
