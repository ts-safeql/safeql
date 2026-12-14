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
--# then UNION without ALL gives nullable manager_id and title columns
WITH RECURSIVE ups AS (
  SELECT id, manager_id, title FROM member WHERE id = 1
  UNION
  SELECT e.id, e.manager_id, e.title FROM member e JOIN ups u ON e.id = u.manager_id
)
SELECT id, manager_id, title FROM ups
--> { id: number; manager_id: number | null; title: string | null }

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

--# then a NULL::integer anchor column is nullable
WITH RECURSIVE chain AS (
  SELECT id, NULL::integer AS boss FROM member WHERE manager_id IS NULL
  UNION ALL
  SELECT e.id, c.id FROM member e JOIN chain c ON e.manager_id = c.id
)
SELECT id, boss FROM chain
--> { id: number; boss: number | null }
