--# setup

CREATE TYPE item_status AS ENUM ('draft', 'published', 'archived');
CREATE DOMAIN handle AS text CHECK (VALUE ~ '^[a-z0-9_]+$');
CREATE DOMAIN positive_int AS int CHECK (VALUE > 0);
CREATE TYPE geo AS (lat double precision, lng double precision);

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL,
  handle handle NOT NULL,
  bio text,
  born date,
  home geo,
  links text[] NOT NULL DEFAULT '{}',
  settings jsonb NOT NULL DEFAULT '{}',
  profile json
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  editor_id int REFERENCES member (id),
  title text NOT NULL,
  body text,
  status item_status NOT NULL DEFAULT 'draft',
  tags text[],
  scores int[] NOT NULL DEFAULT '{}',
  views bigint NOT NULL DEFAULT 0,
  rating numeric(3, 1),
  word_count positive_int,
  published_at timestamptz,
  created_on date NOT NULL DEFAULT current_date,
  meta jsonb
);

CREATE TABLE tag (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  label text NOT NULL UNIQUE,
  color text
);

CREATE TABLE item_tag (
  item_id int NOT NULL REFERENCES item (id),
  tag_id int NOT NULL REFERENCES tag (id),
  PRIMARY KEY (item_id, tag_id)
);

CREATE VIEW published_item AS
  SELECT p.id, p.member_id, p.title, p.published_at, p.rating
  FROM item p
  WHERE p.status = 'published';

--# when a whole row is a leaf of a built object
--# then p.* and a.* come back as full row objects
SELECT jsonb_build_object('item', p.*, 'member', a.*) AS pair
FROM item p
JOIN member a ON a.id = p.member_id
--> { pair: { item: { id: number; member_id: number; editor_id: number | null; title: string; body: string | null; status: 'draft' | 'published' | 'archived'; tags: string[] | null; scores: number[]; views: number; rating: number | null; word_count: number | null; published_at: string | null; created_on: string; meta: any }; member: { id: number; name: string; handle: string; bio: string | null; born: string | null; home: { lat: number | null; lng: number | null } | null; links: string[]; settings: any; profile: any } } }

--# then a star of the LEFT JOIN side is a nullable object
SELECT p.id, jsonb_build_object('editor', e.*) AS editor
FROM item p
LEFT JOIN member e ON e.id = p.editor_id
--> { id: number; editor: { editor: { id: number; name: string; handle: string; bio: string | null; born: string | null; home: { lat: number | null; lng: number | null } | null; links: string[]; settings: any; profile: any } | null } }

--# then a json_build_object() row of the LEFT JOIN side is nullable
SELECT pt.item_id, json_build_object('tag', t) AS wrapped
FROM item_tag pt
LEFT JOIN tag t ON t.id = pt.tag_id AND t.color IS NOT NULL
--> { item_id: number; wrapped: { tag: { id: number; label: string; color: string | null } | null } }

--# then a star of a derived table types the derived columns
SELECT jsonb_build_object('summary', s.*) AS j
FROM (SELECT p.id, p.title, p.rating FROM item p) s
--> { j: { summary: { id: number; title: string; rating: number | null } } }

--# then a star of a WITH query types the WITH query columns
WITH latest AS (
  SELECT p.id, p.title, p.published_at FROM item p ORDER BY p.published_at DESC NULLS LAST LIMIT 5
)
SELECT jsonb_build_object('latest', l.*) AS j
FROM latest l
--> { j: { latest: { id: number; title: string; published_at: string | null } } }

--# then a view row comes back with the view columns
SELECT jsonb_build_object('item', pp) AS j
FROM published_item pp
--> { j: { item: { id: number; member_id: number; title: string; published_at: string | null; rating: number | null } } }
