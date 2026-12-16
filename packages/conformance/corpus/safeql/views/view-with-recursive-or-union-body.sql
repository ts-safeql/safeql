--# setup
CREATE TABLE member (
  handle text NOT NULL UNIQUE
);

CREATE TABLE note (
  id integer PRIMARY KEY,
  parent_id integer REFERENCES note (id),
  body text NOT NULL
);

CREATE TABLE tag (
  name text NOT NULL UNIQUE
);

CREATE VIEW note_thread AS
WITH RECURSIVE thread AS (
  SELECT id, parent_id, body, 1 AS depth FROM note WHERE parent_id IS NULL
  UNION ALL
  SELECT c.id, c.parent_id, c.body, t.depth + 1
  FROM note c JOIN thread t ON c.parent_id = t.id
)
SELECT id, parent_id, body, depth FROM thread;

CREATE VIEW everyone AS
SELECT handle AS name, 'author' AS kind FROM member
UNION ALL
SELECT name, 'tag' FROM tag;

--# when a view body is a recursive WITH or a UNION ALL
--# then the recursive view gives a nullable parent_id and a number depth
SELECT id, parent_id, body, depth FROM note_thread
--> { id: number; parent_id: number | null; body: string; depth: number }

--# then kind is a union of the two literals from the UNION ALL arms
SELECT name, kind FROM everyone
--> { name: string; kind: 'author' | 'tag' }
