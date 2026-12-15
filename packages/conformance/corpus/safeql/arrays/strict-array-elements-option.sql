--# options {"arrayElements":"strict"}

--# setup

CREATE DOMAIN handle AS text CHECK (VALUE ~ '^[a-z0-9_]+$');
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
  tags text[],
  scores int[] NOT NULL DEFAULT '{}'
);

--# when the arrayElements option is strict
--# then the elements of array columns are nullable
SELECT p.tags, p.scores, a.links
FROM item p
JOIN member a ON a.id = p.member_id
--> { tags: (string | null)[] | null; scores: (number | null)[]; links: (string | null)[] }

--# then unnest() of an array column is nullable
SELECT unnest(p.scores) AS score
FROM item p
--> { score: number | null }

--# then ARRAY[] has nullable elements only from a nullable column
SELECT ARRAY[p.id, p.member_id] AS ids, ARRAY[p.id, p.editor_id] AS maybe_ids
FROM item p
--> { ids: number[]; maybe_ids: (number | null)[] }

--# then array_agg() elements are nullable only for a nullable column
SELECT array_agg(p.title) AS titles, array_agg(p.body) AS bodies
FROM item p
--> { titles: string[] | null; bodies: (string | null)[] | null }

--# then subscripts of array columns are nullable
SELECT p.scores[1] AS first_score, a.links[1] AS first_link
FROM item p
JOIN member a ON a.id = p.member_id
--> { first_score: number | null; first_link: string | null }
