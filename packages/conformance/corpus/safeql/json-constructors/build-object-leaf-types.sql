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

CREATE TABLE note (
  parent_id int,
  likes int,
  flagged boolean NOT NULL DEFAULT false
);

CREATE VIEW published_item AS
  SELECT p.id, p.published_at, p.rating
  FROM item p
  WHERE p.status = 'published';

--# when table columns are leaves of a built object
--# then plain column leaves are typed like the columns
SELECT jsonb_build_object('id', a.id, 'name', a.name, 'bio', a.bio) AS card
FROM member a
--> { card: { id: number; name: string; bio: string | null } }

--# when expressions are leaves of a built object
--# then a CASE leaf is typed as the union of the branches
SELECT jsonb_build_object(
  'label', CASE WHEN p.rating IS NULL THEN 'unrated' WHEN p.rating >= 4 THEN 'good' ELSE 'rated' END,
  'score', CASE WHEN p.rating IS NULL THEN NULL ELSE p.rating END
) AS j
FROM item p
--> { j: { label: 'unrated' | 'good' | 'rated'; score: number | null } }
