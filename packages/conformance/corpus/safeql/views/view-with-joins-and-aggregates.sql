--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  handle text NOT NULL UNIQUE
);

CREATE TABLE item (
  id integer PRIMARY KEY,
  member_id integer NOT NULL REFERENCES member (id),
  editor_id integer REFERENCES member (id),
  title text NOT NULL,
  body text,
  status text NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
  views integer NOT NULL DEFAULT 0
);

CREATE VIEW item_card AS
SELECT p.id, p.title, a.handle AS member_handle, e.handle AS editor_handle
FROM item p
JOIN member a ON a.id = p.member_id
LEFT JOIN member e ON e.id = p.editor_id;

CREATE VIEW member_stats AS
SELECT a.id, a.handle, count(p.id) AS items, max(p.views) AS top_views
FROM member a
LEFT JOIN item p ON p.member_id = a.id
GROUP BY a.id, a.handle;

CREATE VIEW published_item AS
SELECT id, title, body FROM item WHERE status = 'published';

--# when a view joins or aggregates tables
--# then only the left joined editor_handle is nullable
SELECT id, title, member_handle, editor_handle FROM item_card
--> { id: number; title: string; member_handle: string; editor_handle: string | null }

--# then a LEFT JOIN to the view makes the view columns nullable
SELECT a.handle, pc.title, pc.editor_handle
FROM member a
LEFT JOIN item_card pc ON pc.member_handle = a.handle
--> { handle: string; title: string | null; editor_handle: string | null }

--# then count() is a string and max() is nullable
SELECT handle, items, top_views FROM member_stats
--> { handle: string; items: string; top_views: number | null }

--# then a star over the aggregate view gives a nullable top_views
SELECT * FROM member_stats
--> { id: number; handle: string; items: string; top_views: number | null }

--# then the body column is nullable through a view with a WHERE
SELECT title, body FROM published_item
--> { title: string; body: string | null }

--# then an inner join of two views gives a non-null title and items
SELECT pc.title, s.items
FROM item_card pc
JOIN member_stats s ON s.handle = pc.member_handle
--> { title: string; items: string }

--# then a FULL JOIN of two views makes both sides nullable
SELECT pp.title, pc.editor_handle
FROM published_item pp
FULL JOIN item_card pc ON pc.id = pp.id
--> { title: string | null; editor_handle: string | null }

--# then columns renamed by an alias list are non-null
SELECT v.who, v.n FROM member_stats AS v (key, who, n)
--> { who: string; n: string }

--# then WHERE IS NOT NULL makes editor_handle non-null
SELECT editor_handle FROM item_card WHERE editor_handle IS NOT NULL
--> { editor_handle: string }

--# then grouping by a nullable view column gives a nullable group key
WITH per_editor AS (
  SELECT editor_handle, count(*) AS edited FROM item_card GROUP BY editor_handle
)
SELECT editor_handle, edited FROM per_editor
--> { editor_handle: string | null; edited: string }

--# then COALESCE with the non-null member_handle is non-null
SELECT coalesce(editor_handle, member_handle) AS responsible FROM item_card
--> { responsible: string }
