--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  handle text NOT NULL UNIQUE
);

CREATE TABLE item (
  id integer PRIMARY KEY,
  member_id integer NOT NULL REFERENCES member (id),
  title text NOT NULL,
  body text,
  status text NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
  views integer NOT NULL DEFAULT 0
);

CREATE TABLE note (
  item_id integer NOT NULL REFERENCES item (id),
  member_id integer REFERENCES member (id),
  body text NOT NULL
);

CREATE TABLE tag (
  id integer PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE item_tag (
  item_id integer NOT NULL REFERENCES item (id),
  tag_id integer NOT NULL REFERENCES tag (id),
  PRIMARY KEY (item_id, tag_id)
);

INSERT INTO member VALUES (-1, 'writer'), (-2, 'commenter');
INSERT INTO item VALUES (-1, -1, 'First', NULL, 'draft', 0);
INSERT INTO note VALUES (-1, -2, 'Nice');

--# when a WITH query takes part in a join
--# then the count from a left joined WITH query is nullable
WITH counts AS (
  SELECT member_id, count(*) AS items FROM item GROUP BY member_id
)
SELECT a.handle, c.items
FROM member a
LEFT JOIN counts c ON c.member_id = a.id
--> { handle: string; items: string | null }

--# then the left side of a RIGHT JOIN of a WITH query to itself is nullable
WITH published AS (
  SELECT id, member_id, title FROM item WHERE status = 'published'
)
SELECT a.title AS first_title, b.title AS second_title
FROM published a
RIGHT JOIN published b ON b.member_id = a.member_id AND b.id > a.id
--> { first_title: string | null; second_title: string }

--# then both FULL JOIN sides are nullable and their COALESCE is a number
WITH writers AS (
  SELECT DISTINCT member_id AS id FROM item
),
commenters AS (
  SELECT DISTINCT member_id AS id FROM note WHERE member_id IS NOT NULL
)
SELECT w.id AS writer, c.id AS commenter, coalesce(w.id, c.id) AS anyone
FROM writers w
FULL JOIN commenters c ON c.id = w.id
--> { writer: number | null; commenter: number | null; anyone: number }

--# then a star over a left joined WITH query makes every column nullable
WITH drafts AS (
  SELECT id, title, body FROM item WHERE status = 'draft'
)
SELECT a.id AS member, d.*
FROM member a
LEFT JOIN drafts d ON d.id = a.id
--> { member: number; id: number | null; title: string | null; body: string | null }

--# then a MATERIALIZED WITH query under a LEFT JOIN gives a nullable name
WITH tag_names AS MATERIALIZED (
  SELECT pt.item_id, t.name FROM item_tag pt JOIN tag t ON t.id = pt.tag_id
)
SELECT p.title, tn.name
FROM item p
LEFT JOIN tag_names tn ON tn.item_id = p.id
--> { title: string; name: string | null }

--# then a NOT MATERIALIZED WITH query under an inner join gives a non-null name
WITH tag_names AS NOT MATERIALIZED (
  SELECT pt.item_id, t.name FROM item_tag pt JOIN tag t ON t.id = pt.tag_id
)
SELECT p.title, tn.name
FROM item p
JOIN tag_names tn ON tn.item_id = p.id
--> { title: string; name: string }

--# then a left joined WITH query over every item gives a non-null literal
WITH every_item AS (SELECT p.id, 'value' AS value FROM item p)
SELECT e.value, p.title
FROM item p
LEFT JOIN every_item e USING (id)
--> { value: 'value'; title: string }

--# then the merged USING key of a FULL JOIN is a number
WITH a AS (SELECT id, title FROM item),
     b AS (SELECT item_id AS id, body FROM note)
SELECT id, title, body FROM a FULL JOIN b USING (id)
--> { id: number; title: string | null; body: string | null }
--~ title is never null: note.item_id is a not-null foreign key to item

--# then a LEFT JOIN LATERAL that reads a WITH query gives a nullable title
WITH members AS (
  SELECT id, handle FROM member
)
SELECT a.handle, top.title
FROM members a
LEFT JOIN LATERAL (
  SELECT title FROM item WHERE item.member_id = a.id ORDER BY views DESC LIMIT 1
) top ON true
--> { handle: string; title: string | null }

--# when one WITH query is read twice and an outer join nulls one reading
--# then only the reading on the nullable side is nullable
WITH writer AS (
  SELECT m.id, m.handle FROM member m
)
SELECT a.handle AS author, b.handle AS reviewer
FROM item i
JOIN writer a ON a.id = i.member_id
LEFT JOIN note n ON n.item_id = i.id
LEFT JOIN writer b ON b.id = n.member_id
--> { author: string; reviewer: string | null }

--# then a WITH query left joined to itself is nullable only on the right
WITH writer AS (
  SELECT m.id, m.handle FROM member m
)
SELECT a.handle AS first_handle, b.handle AS second_handle
FROM writer a
LEFT JOIN writer b ON b.id = a.id + 1
--> { first_handle: string; second_handle: string | null }
