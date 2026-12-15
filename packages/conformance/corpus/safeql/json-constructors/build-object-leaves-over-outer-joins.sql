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
