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
--# then the left side of a RIGHT JOIN of a WITH query to itself is nullable
WITH published AS (
  SELECT id, member_id, title FROM item WHERE status = 'published'
)
SELECT a.title AS first_title, b.title AS second_title
FROM published a
RIGHT JOIN published b ON b.member_id = a.member_id AND b.id > a.id
--> { first_title: string | null; second_title: string }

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
