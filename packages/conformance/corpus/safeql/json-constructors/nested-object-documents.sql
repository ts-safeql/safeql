--# setup

CREATE DOMAIN handle AS text CHECK (VALUE ~ '^[a-z0-9_]+$');

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL,
  handle handle NOT NULL
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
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

CREATE TABLE item_list (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  item_ids int[] NOT NULL DEFAULT '{}'
);

--# when a document nests objects and aggregates
--# then the nested member object and the coalesced tag array are non-null
SELECT
  p.id,
  jsonb_build_object(
    'title', p.title,
    'member', jsonb_build_object('id', a.id, 'name', a.name, 'handle', a.handle),
    'tags', coalesce((
      SELECT jsonb_agg(t.label ORDER BY t.label)
      FROM item_tag pt
      JOIN tag t ON t.id = pt.tag_id
      WHERE pt.item_id = p.id
    ), '[]')
  ) AS item
FROM item p
JOIN member a ON a.id = p.member_id
--> { id: number; item: { title: string; member: { id: number; name: string; handle: string }; tags: string[] } }

--# then jsonb_agg() over unnest WITH ORDINALITY is a nullable array
SELECT
  s.id,
  (
    SELECT jsonb_agg(jsonb_build_object('position', x.n, 'item', p.title) ORDER BY x.n)
    FROM unnest(s.item_ids) WITH ORDINALITY AS x(item_id, n)
    JOIN item p ON p.id = x.item_id
  ) AS items
FROM item_list s
--> { id: number; items: { position: number; item: string }[] | null }

--# then an array of objects from LEFT JOIN LATERAL is a nullable leaf
SELECT a.id, jsonb_build_object('name', a.name, 'recent', r.list) AS j
FROM member a
LEFT JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title)) AS list
  FROM (SELECT * FROM item p WHERE p.member_id = a.id ORDER BY p.id DESC LIMIT 3) p
) r ON true
--> { id: number; j: { name: string; recent: { id: number; title: string }[] | null } }
