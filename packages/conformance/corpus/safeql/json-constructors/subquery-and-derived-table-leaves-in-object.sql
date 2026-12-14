--# setup

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  editor_id int REFERENCES member (id),
  title text NOT NULL,
  views bigint NOT NULL DEFAULT 0,
  rating numeric(3, 1),
  published_at timestamptz
);

CREATE TABLE note (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  item_id int NOT NULL REFERENCES item (id),
  likes int,
  created_at timestamp NOT NULL DEFAULT now()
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

--# when subqueries, derived tables and VALUES feed a built object
--# then a count() subquery is a number leaf and a max() subquery nullable
SELECT
  p.id,
  jsonb_build_object(
    'notes', (SELECT count(*) FROM note c WHERE c.item_id = p.id),
    'latest', (SELECT max(c.created_at) FROM note c WHERE c.item_id = p.id)
  ) AS activity
FROM item p
--> { id: number; activity: { notes: number; latest: string | null } }

--# then an object built in a scalar subquery is nullable
SELECT
  p.id,
  (
    SELECT jsonb_build_object('title', p.title, 'member', a.name)
    FROM member a
    WHERE a.id = p.member_id
  ) AS j
FROM item p
--> { id: number; j: { title: string; member: string } | null }
--~ j is never null: member_id is a not-null foreign key, so the subquery finds its member

--# then ungrouped aggregates from a derived table are nullable leaves
SELECT jsonb_build_object('total', d.total, 'average', d.average, 'latest', d.latest) AS j
FROM (
  SELECT sum(views) AS total, avg(rating) AS average, max(published_at) AS latest
  FROM item
) d
--> { j: { total: number | null; average: number | null; latest: string | null } }

--# then an array_agg() subquery leaf is a nullable array
SELECT
  p.id,
  jsonb_build_object(
    'labels',
    (SELECT array_agg(t.label ORDER BY t.label) FROM item_tag pt JOIN tag t ON t.id = pt.tag_id WHERE pt.item_id = p.id)
  ) AS j
FROM item p
--> { id: number; j: { labels: string[] | null } }

--# then a merged JOIN USING column comes back as a number leaf
SELECT jsonb_build_object('item', item_id, 'tag', pt.tag_id) AS j
FROM item_tag pt
JOIN (SELECT id AS item_id, title FROM item) x USING (item_id)
--> { j: { item: number; tag: number } }

--# then derived count() is a number leaf and max() a nullable leaf
SELECT jsonb_build_object('n', d.n, 'at', d.at) AS j
FROM (SELECT count(*) AS n, max(created_at) AS at FROM note) d
--> { j: { n: number; at: string | null } }

--# then a derived LEFT JOIN column is a nullable leaf
SELECT jsonb_build_object('title', d.title, 'editor', d.editor) AS j
FROM (
  SELECT p.title, e.name AS editor
  FROM item p
  LEFT JOIN member e ON e.id = p.editor_id
) d
--> { j: { title: string; editor: string | null } }

--# then a derived GROUP BY key is a number and max() leaves are nullable
SELECT jsonb_build_object('member', d.member_id, 'items', d.items, 'best', d.best, 'last', d.last) AS j
FROM (
  SELECT p.member_id, count(*) AS items, max(p.rating) AS best, max(p.published_at) AS last
  FROM item p
  GROUP BY p.member_id
) d
--> { j: { member: number; items: number; best: number | null; last: string | null } }

--# then derived now(), current_date and localtimestamp leaves are strings
SELECT jsonb_build_object('at', d.at, 'day', d.day, 'stamp', d.stamp) AS j
FROM (SELECT now() AS at, current_date AS day, localtimestamp AS stamp) d
--> { j: { at: string; day: string; stamp: string } }

--# then derived bigint, numeric and real leaves come back as numbers
SELECT jsonb_build_object('big', d.big, 'exact', d.exact, 'real', d.r) AS j
FROM (SELECT p.views AS big, p.rating AS exact, p.rating::real AS r FROM item p) d
--> { j: { big: number; exact: number | null; real: number | null } }

--# then an object built in CROSS JOIN LATERAL is typed by the outer columns
SELECT c.id, x.j
FROM note c
CROSS JOIN LATERAL (SELECT jsonb_build_object('note', c.id, 'likes', c.likes) AS j) x
--> { id: number; j: { note: number; likes: number | null } }

--# then two aggregate subqueries in one object are nullable arrays
SELECT jsonb_build_object(
  'ids', (SELECT jsonb_agg(p.id) FROM item p),
  'titles', (SELECT json_agg(p.title) FROM item p)
) AS j
--> { j: { ids: number[] | null; titles: string[] | null } }

--# then a VALUES column with a NULL row is a nullable leaf
SELECT jsonb_build_object('code', v.code, 'label', v.label) AS j
FROM (VALUES ('a', 'Alpha'), ('b', NULL)) AS v(code, label)
--> { j: { code: string; label: string | null } }

--# then an object built in a subquery without FROM is a non-null object
select (select jsonb_build_object('id', m.id)) as j from member m
--> { j: { id: number } }
