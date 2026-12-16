--# setup
CREATE DOMAIN work_email AS text CHECK (VALUE LIKE '%@%');

CREATE TABLE team (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  parent_id int REFERENCES team (id),
  name text NOT NULL
);

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  manager_id int REFERENCES member (id),
  team_id int REFERENCES team (id),
  full_name text NOT NULL,
  email work_email NOT NULL,
  salary numeric(12, 2),
  left_on date,
  remote boolean
);

--# when jsonb_agg() collects objects built from WITH queries
--# then objects from a recursive WITH query come back as a non-null array
WITH RECURSIVE chain AS (
  SELECT e.id, e.manager_id, e.full_name, 1 AS depth
  FROM member e
  UNION ALL
  SELECT c.id, m.manager_id, m.full_name, c.depth + 1
  FROM chain c
  JOIN member m ON m.id = c.manager_id
)
SELECT c.id, jsonb_agg(jsonb_build_object('name', c.full_name, 'depth', c.depth) ORDER BY c.depth) AS path
FROM chain c
GROUP BY c.id
--> { id: number; path: { name: string; depth: number }[] }

--# then a recursive array column inside the objects is a number array
WITH RECURSIVE tree AS (
  SELECT d.id, d.parent_id, d.name, ARRAY[d.id] AS trail
  FROM team d
  WHERE d.parent_id IS NULL
  UNION ALL
  SELECT d.id, d.parent_id, d.name, t.trail || d.id
  FROM tree t
  JOIN team d ON d.parent_id = t.id
)
SELECT jsonb_agg(jsonb_build_object('id', t.id, 'parent', t.parent_id, 'trail', t.trail)) AS nodes
FROM tree t
--> { nodes: { id: number; parent: number | null; trail: number[] }[] | null }

--# then a recursive term that nests the array leaves its shape untyped
WITH RECURSIVE tree AS (
  SELECT d.id, ARRAY[d.id] AS edges
  FROM team d
  WHERE d.parent_id IS NULL
  UNION ALL
  SELECT d.id, ARRAY[[t.id, d.id]]
  FROM tree t
  JOIN team d ON d.parent_id = t.id
)
SELECT jsonb_agg(jsonb_build_object('id', t.id, 'edges', t.edges)) AS nodes
FROM tree t
--> { nodes: { id: number; edges: any }[] | null }

--# then chained WITH queries over a LEFT JOIN give a nullable array
WITH staff AS (
  SELECT e.id, e.team_id, e.full_name, e.salary FROM member e WHERE e.left_on IS NULL
), by_team AS (
  SELECT s.team_id, jsonb_agg(jsonb_build_object('name', s.full_name, 'salary', s.salary)) AS people
  FROM staff s
  GROUP BY s.team_id
)
SELECT d.name, b.people
FROM team d
LEFT JOIN by_team b ON b.team_id = d.id
--> { name: string; people: { name: string; salary: number | null }[] | null }

--# then objects aggregated in a later WITH query come back as an array
WITH cards AS (
  SELECT e.id, jsonb_build_object('name', e.full_name, 'email', e.email) AS card FROM member e
), grouped AS (
  SELECT e.team_id, jsonb_agg(c.card) AS cards
  FROM member e
  JOIN cards c ON c.id = e.id
  GROUP BY e.team_id
)
SELECT g.team_id, g.cards FROM grouped g
--> { team_id: number | null; cards: { name: string; email: string }[] }

--# then a WITH inside a scalar subquery gives a nullable array
WITH active AS (SELECT * FROM member WHERE left_on IS NULL)
SELECT
  d.id,
  (
    WITH mine AS (SELECT a.full_name, a.remote FROM active a WHERE a.team_id = d.id)
    SELECT jsonb_agg(jsonb_build_object('name', mine.full_name, 'remote', mine.remote)) FROM mine
  ) AS people
FROM team d
--> { id: number; people: { name: string; remote: boolean | null }[] | null }
