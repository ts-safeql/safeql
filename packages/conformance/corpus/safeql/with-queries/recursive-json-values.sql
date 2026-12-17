--# setup
CREATE TABLE item (id int PRIMARY KEY, title text NOT NULL, score int);
INSERT INTO item VALUES (1, 'a', NULL);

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
--> { list: any[]; built: any[] }

--# when JSON is built from a column of a WITH RECURSIVE query
--# then numbers that start from a UNION or unnest() stay numbers
WITH RECURSIVE t (total, counter, n) AS (
  SELECT u.id, c.id, 1
  FROM (SELECT id FROM item UNION ALL SELECT 2) u
  CROSS JOIN unnest(ARRAY[1, 2]) AS c (id)
  UNION ALL
  SELECT total + 1, counter + 1, n + 1 FROM t WHERE n < 2
)
SELECT to_json(total) AS total, to_json(counter) AS counter FROM t
--> { total: number; counter: number }

--# then array elements that can be NULL in any step are nullable
WITH RECURSIVE t (scores, steps, n) AS (
  SELECT ARRAY[score], ARRAY[1], 1 FROM item
  UNION ALL
  SELECT scores, steps || NULL::int, n + 1 FROM t WHERE n < 2
)
SELECT to_json(scores) AS scores, to_json(steps) AS steps FROM t
--> { scores: (number | null)[]; steps: (number | null)[] }

--# then an array keeps its dimensions when each step keeps them
WITH RECURSIVE t (path, grid, n) AS (
  SELECT ARRAY[1], ARRAY[[1]], 1
  UNION ALL
  SELECT path || n, grid || ARRAY[[n]], n + 1 FROM t WHERE n < 3
)
SELECT to_json(path) AS path, to_json(grid) AS grid FROM t
--> { path: number[]; grid: number[][] }
