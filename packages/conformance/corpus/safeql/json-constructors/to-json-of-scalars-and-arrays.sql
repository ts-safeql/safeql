--# setup

CREATE TYPE item_status AS ENUM ('draft', 'published', 'archived');
CREATE DOMAIN handle AS text CHECK (VALUE ~ '^[a-z0-9_]+$');
CREATE TYPE geo AS (lat double precision, lng double precision);

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  handle handle NOT NULL,
  born date,
  home geo
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  title text NOT NULL,
  status item_status NOT NULL DEFAULT 'draft',
  tags text[],
  scores int[] NOT NULL DEFAULT '{}',
  views bigint NOT NULL DEFAULT 0,
  published_at timestamptz,
  created_on date NOT NULL DEFAULT current_date
);

CREATE TABLE note (
  item_id int NOT NULL REFERENCES item (id),
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE item_list (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  item_ids int[] NOT NULL DEFAULT '{}'
);

--# when to_json() or to_jsonb() is called on a scalar or array
--# then each scalar is typed like the column in JSON form
SELECT
  to_jsonb(p.title) AS title,
  to_jsonb(p.views) AS views,
  to_jsonb(p.published_at) AS published,
  to_jsonb(p.tags) AS tags,
  to_jsonb(p.status) AS status
FROM item p
--> { title: string; views: number; published: string | null; tags: string[] | null; status: 'draft' | 'published' | 'archived' }

--# then array_to_json() of array columns comes back as typed arrays
SELECT array_to_json(p.scores) AS scores, array_to_json(p.tags) AS tags
FROM item p
--> { scores: number[]; tags: string[] | null }

--# then a domain comes back as the base type and a composite array as objects
SELECT to_jsonb(a.handle) AS handle, to_jsonb(ARRAY[a.home]) AS homes
FROM member a
--> { handle: string; homes: ({ lat: number | null; lng: number | null } | null)[] }

--# then date and timestamp values come back as strings
SELECT to_jsonb(p.created_on) AS created, to_json(a.born) AS born, to_json(c.created_at) AS commented
FROM item p
JOIN member a ON a.id = p.member_id
JOIN note c ON c.item_id = p.id
--> { created: string; born: string | null; commented: string }

--# then an int array column comes back as number[]
SELECT s.id, to_jsonb(s.item_ids) AS ids, jsonb_build_object('ids', s.item_ids) AS j
FROM item_list s
--> { id: number; ids: number[]; j: { ids: number[] } }
