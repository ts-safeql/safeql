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

--# then the body column is nullable through a view with a WHERE
SELECT title, body FROM published_item
--> { title: string; body: string | null }

--# then a FULL JOIN of two views makes both sides nullable
SELECT pp.title, pc.editor_handle
FROM published_item pp
FULL JOIN item_card pc ON pc.id = pp.id
--> { title: string | null; editor_handle: string | null }
