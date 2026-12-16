--# setup

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL,
  bio text
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  title text NOT NULL,
  views bigint NOT NULL DEFAULT 0,
  rating numeric(3, 1)
);

CREATE TABLE note (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  item_id int NOT NULL REFERENCES item (id),
  likes int
);

CREATE TABLE tag (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  label text NOT NULL UNIQUE,
  color text
);

--# when a bare name in a built object matches a column and an alias
--# then the bare name is typed as the column
SELECT jsonb_build_object('likes', likes) AS j
FROM note likes
--> { j: { likes: number | null } }

--# when an object is built inside a WITH query
--# then a WITH query named like the table reads the base table
WITH item AS (
  SELECT jsonb_build_object('title', item.title, 'views', item.views) AS card
  FROM item
)
SELECT card FROM item
--> { card: { title: string; views: number } }

--# then an object over an earlier WITH query is typed by its columns
WITH a AS (
  SELECT id, name, bio FROM member
), b AS (
  SELECT jsonb_build_object('name', a.name, 'bio', a.bio) AS j FROM a
)
SELECT j FROM b
--> { j: { name: string; bio: string | null } }

--# then an object at the end of a long WITH chain is typed through every step
WITH a AS (
  SELECT id, member_id, rating FROM item
), b AS (
  SELECT member_id, max(rating) AS best FROM a GROUP BY member_id
), c AS (
  SELECT b.member_id, b.best, au.name FROM b JOIN member au ON au.id = b.member_id
), d AS (
  SELECT jsonb_build_object('member', c.name, 'best', c.best) AS j FROM c
)
SELECT j FROM d
--> { j: { member: string; best: number | null } }

--# then now() through a WITH query is a string leaf
WITH t AS (SELECT now() AS at, p.id FROM item p)
SELECT jsonb_build_object('at', t.at, 'id', t.id) AS j
FROM t
--> { j: { at: string; id: number } }

--# when a bare name is aggregated with jsonb_agg()
--# then a table name with no matching column gives a nullable array of rows
SELECT jsonb_agg(tag) AS tags
FROM tag
--> { tags: { id: number; label: string; color: string | null }[] | null }

--# then a name shared by a column and an alias gives an array of the column
SELECT jsonb_agg(likes) AS j
FROM note likes
--> { j: (number | null)[] | null }

--# when a WITH query shadows the table it reads
--# then jsonb_agg() of the built objects comes back as an array of objects
WITH note AS (
  SELECT jsonb_build_object('id', note.id, 'likes', note.likes) AS card, note.item_id
  FROM note
)
SELECT note.item_id, jsonb_agg(note.card) AS cards
FROM note
GROUP BY note.item_id
--> { item_id: number; cards: { id: number; likes: number | null }[] }

--# then two reads of the shadowing WITH query come back as typed objects
WITH tag AS (SELECT jsonb_build_object('label', tag.label, 'color', tag.color) AS t FROM tag)
SELECT a.t AS first, b.t AS second
FROM tag a
CROSS JOIN tag b
--> { first: { label: string; color: string | null }; second: { label: string; color: string | null } }
