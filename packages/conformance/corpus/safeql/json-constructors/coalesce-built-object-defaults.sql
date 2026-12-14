--# setup

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL,
  born date
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  editor_id int REFERENCES member (id),
  title text NOT NULL,
  rating numeric(3, 1)
);

CREATE TABLE note (
  item_id int NOT NULL REFERENCES item (id)
);

--# when COALESCE gives a built object a default
--# then an empty object default makes every key optional
SELECT
  a.id,
  coalesce(
    (
      SELECT jsonb_build_object('id', p.id, 'title', p.title)
      FROM item p
      WHERE p.member_id = a.id
      ORDER BY p.id DESC
      LIMIT 1
    ),
    '{}'
  ) AS latest
FROM member a
--> { id: number; latest: { id?: number; title?: string } }

--# then an empty array default comes back as a union with any[]
SELECT
  a.id,
  coalesce(
    (SELECT jsonb_build_object('title', p.title) FROM item p WHERE p.member_id = a.id LIMIT 1),
    '[]'::jsonb
  ) AS latest
FROM member a
--> { id: number; latest: { title: string } | any[] }

--# then an object default with other keys comes back as a union of both objects
SELECT
  a.id,
  coalesce(
    (SELECT jsonb_build_object('title', p.title) FROM item p WHERE p.member_id = a.id LIMIT 1),
    jsonb_build_object('missing', true)
  ) AS latest
FROM member a
--> { id: number; latest: { title: string } | { missing: boolean } }

--# then a JSON null default makes the object nullable
SELECT
  a.id,
  coalesce(
    (SELECT jsonb_build_object('title', p.title) FROM item p WHERE p.member_id = a.id LIMIT 1),
    'null'::jsonb
  ) AS latest
FROM member a
--> { id: number; latest: { title: string } | null }

--# then a '{}'::json default makes the json_build_object() keys optional
SELECT
  a.id,
  coalesce((SELECT json_build_object('id', p.id, 'rating', p.rating) FROM item p WHERE p.member_id = a.id LIMIT 1), '{}'::json) AS latest
FROM member a
--> { id: number; latest: { id?: number; rating?: number | null } }

--# then a coalesced object nested in another object has optional keys
SELECT
  a.id,
  jsonb_build_object(
    'name', a.name,
    'latest', coalesce((SELECT jsonb_build_object('title', p.title) FROM item p WHERE p.member_id = a.id LIMIT 1), '{}')
  ) AS j
FROM member a
--> { id: number; j: { name: string; latest: { title?: string } } }

--# then the born key is optional and nullable under an empty object default
SELECT
  p.id,
  coalesce(
    (SELECT jsonb_build_object('name', e.name, 'born', e.born) FROM member e WHERE e.id = p.editor_id),
    '{}'
  ) AS editor
FROM item p
--> { id: number; editor: { name?: string; born?: string | null } }

--# then an empty object default over a LEFT JOIN makes the key optional
SELECT
  p.id,
  coalesce(x.j, '{}') AS stats
FROM item p
LEFT JOIN (
  SELECT c.item_id, jsonb_build_object('notes', count(*)) AS j
  FROM note c
  GROUP BY c.item_id
) x ON x.item_id = p.id
--> { id: number; stats: { notes?: number } }
