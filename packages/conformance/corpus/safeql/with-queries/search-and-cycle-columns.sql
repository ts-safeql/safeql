--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  parent_id integer
);

--# when a recursive WITH query has a SEARCH clause
--# then the SEARCH DEPTH FIRST column is non-null
WITH RECURSIVE tree AS (
  SELECT id, parent_id FROM team WHERE parent_id IS NULL
  UNION ALL
  SELECT t.id, t.parent_id FROM team t JOIN tree ON t.parent_id = tree.id
) SEARCH DEPTH FIRST BY id SET visit_order
SELECT id, visit_order FROM tree
--> { id: number; visit_order: string }

--# then the SEARCH BREADTH FIRST column is non-null
WITH RECURSIVE tree AS (
  SELECT id, parent_id FROM team WHERE parent_id IS NULL
  UNION ALL
  SELECT t.id, t.parent_id FROM team t JOIN tree ON t.parent_id = tree.id
) SEARCH BREADTH FIRST BY id SET visit_order
SELECT id, visit_order FROM tree
--> { id: number; visit_order: string }

--# when a recursive WITH query has a CYCLE clause
--# then the cycle mark is a non-null boolean and the path is non-null
WITH RECURSIVE tree AS (
  SELECT id, parent_id FROM team WHERE parent_id IS NULL
  UNION ALL
  SELECT t.id, t.parent_id FROM team t JOIN tree ON t.parent_id = tree.id
) CYCLE id SET is_cycle USING path
SELECT id, is_cycle, path FROM tree
--> { id: number; is_cycle: boolean; path: string }

--# then a mark with its own values is a non-null string
WITH RECURSIVE tree AS (
  SELECT id, parent_id FROM team WHERE parent_id IS NULL
  UNION ALL
  SELECT t.id, t.parent_id FROM team t JOIN tree ON t.parent_id = tree.id
) CYCLE id SET looped TO 'yes' DEFAULT 'no' USING path
SELECT id, looped FROM tree
--> { id: number; looped: string }
