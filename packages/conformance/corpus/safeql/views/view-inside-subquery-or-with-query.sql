--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  handle text NOT NULL UNIQUE
);

CREATE TABLE item (
  id integer PRIMARY KEY,
  member_id integer NOT NULL REFERENCES member (id),
  editor_id integer REFERENCES member (id),
  title text NOT NULL
);

CREATE TABLE tag (
  name text NOT NULL UNIQUE
);

CREATE VIEW item_card AS
SELECT p.id, e.handle AS editor_handle
FROM item p
LEFT JOIN member e ON e.id = p.editor_id;

CREATE VIEW member_stats AS
SELECT a.id, count(p.id) AS items
FROM member a
LEFT JOIN item p ON p.member_id = a.id
GROUP BY a.id;

CREATE VIEW everyone AS
SELECT handle AS name, 'author' AS kind FROM member
UNION ALL
SELECT name, 'tag' FROM tag;

--# when a view is read inside a subquery or WITH query
--# then a view in a left joined WITH query gives a nullable editor_handle
WITH cards AS (SELECT id, editor_handle FROM item_card)
SELECT p.title, c.editor_handle
FROM item p
LEFT JOIN cards c ON c.id = p.id
--> { title: string; editor_handle: string | null }

--# then a view in a scalar subquery gives a nullable count
SELECT a.handle, (SELECT s.items FROM member_stats s WHERE s.id = a.id) AS items FROM member a
--> { handle: string; items: string | null }
--~ items is never null: member_stats has a row with a count for every member

--# then the tag name is non-null when a correlated EXISTS reads a view
SELECT t.name FROM tag t WHERE EXISTS (SELECT 1 FROM everyone e WHERE e.name = t.name AND e.kind = 'author')
--> { name: string }
