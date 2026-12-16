--# setup

CREATE TYPE item_status AS ENUM ('draft', 'published', 'archived');
CREATE TYPE geo AS (lat double precision, lng double precision);

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL,
  born date,
  home geo
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  editor_id int REFERENCES member (id),
  title text NOT NULL,
  status item_status NOT NULL DEFAULT 'draft',
  views bigint NOT NULL DEFAULT 0,
  rating numeric(3, 1)
);

CREATE TABLE note (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  item_id int NOT NULL REFERENCES item (id),
  member_id int REFERENCES member (id),
  parent_id int REFERENCES note (id),
  body text NOT NULL,
  likes int,
  flagged boolean NOT NULL DEFAULT false,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE tag (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  label text NOT NULL UNIQUE,
  color text
);

--# when a row is turned into JSON
--# then to_json() of a table row types timestamp columns as strings
SELECT to_json(c) AS note
FROM note c
WHERE c.flagged
--> { note: { id: number; item_id: number; member_id: number | null; parent_id: number | null; body: string; likes: number | null; flagged: boolean; created_at: string } }

--# then row_to_json() of a derived table is typed by its columns
SELECT row_to_json(x) AS summary
FROM (
  SELECT p.id, p.title, a.name AS member
  FROM item p
  JOIN member a ON a.id = p.member_id
) x
--> { summary: { id: number; title: string; member: string } }

--# then row_to_json() of a derived LEFT JOIN has nullable fields
SELECT row_to_json(x) AS summary
FROM (
  SELECT p.id, e.name AS editor, e.born AS editor_born
  FROM item p
  LEFT JOIN member e ON e.id = p.editor_id
) x
--> { summary: { id: number; editor: string | null; editor_born: string | null } }

--# then to_json() of ROW() names the keys f1, f2 and f3
SELECT to_json(row(p.id, p.title, p.rating)) AS j
FROM item p
--> { j: { f1: number; f2: string; f3: number | null } }

--# then row_to_json() of a composite column is a nullable object
SELECT a.id, row_to_json(a.home) AS home
FROM member a
--> { id: number; home: { lat: number | null; lng: number | null } | null }

--# then row_to_json() with pretty set to true is typed by the row columns
SELECT row_to_json(t, true) AS j
FROM tag t
--> { j: { id: number; label: string; color: string | null } }

--# then to_jsonb() of ROW() types an enum field as the enum labels
SELECT to_jsonb(row(p.views, p.rating, p.status)) AS j
FROM item p
--> { j: { f1: number; f2: number | null; f3: 'draft' | 'published' | 'archived' } }

--# then to_json() of an ARRAY of rows comes back as an array of objects
SELECT to_json(ARRAY(SELECT t FROM tag t ORDER BY t.id)) AS tags
--> { tags: { id: number; label: string; color: string | null }[] }

--# then row_to_json() of a LATERAL row is typed by the outer columns
SELECT p.id, row_to_json(x) AS j
FROM item p
CROSS JOIN LATERAL (SELECT p.title, p.rating) x
--> { id: number; j: { title: string; rating: number | null } }
