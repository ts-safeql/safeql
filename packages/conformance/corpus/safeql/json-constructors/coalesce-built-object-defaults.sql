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

--# then a JSON null default makes the object nullable
SELECT
  a.id,
  coalesce(
    (SELECT jsonb_build_object('title', p.title) FROM item p WHERE p.member_id = a.id LIMIT 1),
    'null'::jsonb
  ) AS latest
FROM member a
--> { id: number; latest: { title: string } | null }
