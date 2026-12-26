--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  parent_id integer REFERENCES team (id)
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  name text NOT NULL,
  title text,
  manager_id integer REFERENCES member (id),
  team_id integer NOT NULL REFERENCES team (id),
  salary numeric(12, 2)
);

--# when a WITH RECURSIVE query is read
--# then the depth counter is a number and manager_id is nullable
WITH RECURSIVE chain AS (
  SELECT id, name, manager_id, 0 AS depth FROM member WHERE manager_id IS NULL
  UNION ALL
  SELECT e.id, e.name, e.manager_id, c.depth + 1
  FROM member e JOIN chain c ON e.manager_id = c.id
)
SELECT id, name, manager_id, depth FROM chain
--> { id: number; name: string; manager_id: number | null; depth: number }

--# then text literals in the anchor are typed as string
WITH RECURSIVE chain AS (
  SELECT id, name::text AS path, 'root' AS kind FROM member WHERE manager_id IS NULL
  UNION ALL
  SELECT e.id, c.path || ' > ' || e.name, 'report'
  FROM member e JOIN chain c ON e.manager_id = c.id
)
SELECT id, path, kind FROM chain
--> { id: number; path: string; kind: string }

--# then a column list names the counter column i
WITH RECURSIVE n (i) AS (
  SELECT 1
  UNION ALL
  SELECT i + 1 FROM n WHERE i < 10
)
SELECT i FROM n
--> { i: number }

--# then an array trail is number[] and a left joined name is nullable
WITH RECURSIVE tree AS (
  SELECT id, name, parent_id, ARRAY[id] AS trail FROM team WHERE parent_id IS NULL
  UNION ALL
  SELECT d.id, d.name, d.parent_id, t.trail || d.id
  FROM team d JOIN tree t ON d.parent_id = t.id
)
SELECT t.name, t.trail, head.name AS head_name
FROM tree t
LEFT JOIN member head ON head.team_id = t.id AND head.manager_id IS NULL
--> { name: string; trail: number[]; head_name: string | null }

--# then UNION without ALL gives nullable manager_id and title columns
WITH RECURSIVE ups AS (
  SELECT id, manager_id, title FROM member WHERE id = 1
  UNION
  SELECT e.id, e.manager_id, e.title FROM member e JOIN ups u ON e.id = u.manager_id
)
SELECT id, manager_id, title FROM ups
--> { id: number; manager_id: number | null; title: string | null }

--# then sum() over the recursive rows is nullable and count() is a string
WITH RECURSIVE below AS (
  SELECT id, salary FROM member WHERE id = 1
  UNION ALL
  SELECT e.id, e.salary FROM member e JOIN below b ON e.manager_id = b.id
)
SELECT count(*) AS team_size, sum(salary) AS payroll FROM below
--> { team_size: string; payroll: string | null }

--# then a query sorted by the SEARCH DEPTH FIRST column returns id and name
WITH RECURSIVE tree AS (
  SELECT id, name, parent_id FROM team WHERE parent_id IS NULL
  UNION ALL
  SELECT d.id, d.name, d.parent_id FROM team d JOIN tree t ON d.parent_id = t.id
) SEARCH DEPTH FIRST BY id SET ordercol
SELECT id, name FROM tree ORDER BY ordercol
--> { id: number; name: string }

--# then the CYCLE mark column is_cycle comes back as a boolean
WITH RECURSIVE walk AS (
  SELECT id, manager_id FROM member
  UNION ALL
  SELECT w.id, e.manager_id FROM walk w JOIN member e ON e.id = w.manager_id
) CYCLE id SET is_cycle USING route
SELECT id, manager_id, is_cycle FROM walk
--> { id: number; manager_id: number | null; is_cycle: boolean }

--# then level in a recursive item beside a plain sibling is a number
WITH RECURSIVE roots AS (
  SELECT id FROM team WHERE parent_id IS NULL
),
tree AS (
  SELECT d.id, 1 AS level FROM team d JOIN roots r ON r.id = d.id
  UNION ALL
  SELECT d.id, t.level + 1 FROM team d JOIN tree t ON d.parent_id = t.id
)
SELECT t.id, t.level, e.name AS someone
FROM tree t
LEFT JOIN member e ON e.team_id = t.id
--> { id: number; level: number; someone: string | null }

--# then a NULL::integer anchor column is nullable
WITH RECURSIVE chain AS (
  SELECT id, NULL::integer AS boss FROM member WHERE manager_id IS NULL
  UNION ALL
  SELECT e.id, c.id FROM member e JOIN chain c ON e.manager_id = c.id
)
SELECT id, boss FROM chain
--> { id: number; boss: number | null }

--# then max() over a recursive WITH in a scalar subquery is nullable
SELECT e.name,
  (WITH RECURSIVE up AS (
     SELECT manager_id, 1 AS hops FROM member WHERE id = e.id
     UNION ALL
     SELECT m.manager_id, up.hops + 1 FROM member m JOIN up ON m.id = up.manager_id
   ) SELECT max(hops) FROM up) AS levels
FROM member e
--> { name: string; levels: number | null }
--~ levels is never null: the WITH query starts with the member's own row, so max() has a row

--# when the recursive arm passes its own row to a subquery in a strict call
--# then the title that the call tests is non-null
WITH RECURSIVE ranks (level, title) AS (
  SELECT 1, 'Lead'
  UNION
  SELECT r.level + 1, m.title
  FROM ranks r, member m
  WHERE r.level < 3 AND substring(m.title, (SELECT r.level)) = 'Lead'
)
SELECT level, title FROM ranks
--> { level: number; title: string }
