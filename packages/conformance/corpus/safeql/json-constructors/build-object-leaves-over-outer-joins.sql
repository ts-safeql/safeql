--# setup

CREATE DOMAIN handle AS text CHECK (VALUE ~ '^[a-z0-9_]+$');
CREATE TYPE geo AS (lat double precision, lng double precision);

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL,
  handle handle NOT NULL,
  home geo
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  editor_id int REFERENCES member (id),
  title text NOT NULL
);

CREATE TABLE tag (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  label text NOT NULL UNIQUE
);

CREATE TABLE item_tag (
  item_id int NOT NULL REFERENCES item (id),
  tag_id int NOT NULL REFERENCES tag (id),
  PRIMARY KEY (item_id, tag_id)
);

--# when a built object reads columns of an outer join
--# then a leaf from the LEFT JOIN side is nullable
SELECT p.id, jsonb_build_object('title', p.title, 'editor', e.name) AS byline
FROM item p
LEFT JOIN member e ON e.id = p.editor_id
--> { id: number; byline: { title: string; editor: string | null } }

--# then a nested object over the LEFT JOIN side has nullable leaves
SELECT
  p.id,
  jsonb_build_object(
    'member', jsonb_build_object('id', a.id, 'handle', a.handle),
    'editor', jsonb_build_object('id', e.id, 'handle', e.handle)
  ) AS people
FROM item p
JOIN member a ON a.id = p.member_id
LEFT JOIN member e ON e.id = p.editor_id
--> { id: number; people: { member: { id: number; handle: string }; editor: { id: number | null; handle: string | null } } }

--# then a leaf from the table before a RIGHT JOIN is nullable
SELECT jsonb_build_object('item', p.title, 'tag', t.label) AS j
FROM item_tag pt
JOIN item p ON p.id = pt.item_id
RIGHT JOIN tag t ON t.id = pt.tag_id
--> { j: { item: string | null; tag: string } }

--# then leaves from both sides of a FULL JOIN are nullable
SELECT jsonb_build_object('member', a.name, 'item', p.title) AS j
FROM member a
FULL JOIN item p ON p.member_id = a.id
--> { j: { member: string | null; item: string | null } }

--# then a composite leaf from the LEFT JOIN side is nullable
SELECT p.id, jsonb_build_object('home', e.home) AS j
FROM item p
LEFT JOIN member e ON e.id = p.editor_id
--> { id: number; j: { home: { lat: number | null; lng: number | null } | null } }
