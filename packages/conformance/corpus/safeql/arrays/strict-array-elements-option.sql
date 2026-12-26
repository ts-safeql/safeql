--# options {"arrayElements":"strict"}

--# setup

CREATE DOMAIN handle AS text CHECK (VALUE ~ '^[a-z0-9_]+$');
CREATE DOMAIN rating AS int;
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
  scores int[] NOT NULL DEFAULT '{}',
  ratings rating[] NOT NULL DEFAULT '{}'
);

CREATE FUNCTION list_pairs() RETURNS SETOF int[]
LANGUAGE plpgsql AS $$ BEGIN RETURN NEXT ARRAY[1, NULL]; RETURN NEXT ARRAY[3, 4]; END $$;

CREATE FUNCTION array_remove(boolean[], boolean) RETURNS boolean[]
LANGUAGE sql AS $$ SELECT ARRAY[NULL::boolean] $$;

--# when the arrayElements option is strict
--# then the elements of array columns are nullable
SELECT p.tags, p.scores, a.links
FROM item p
JOIN member a ON a.id = p.member_id
--> { tags: (string | null)[] | null; scores: (number | null)[]; links: (string | null)[] }

--# then the elements of a domain array column are nullable strings
SELECT p.ratings
FROM item p
--> { ratings: (string | null)[] }

--# then unnest() of an array column is nullable
SELECT unnest(p.scores) AS score
FROM item p
--> { score: number | null }

--# then array columns inside jsonb_build_object() have nullable elements
SELECT jsonb_build_object('tags', p.tags, 'scores', p.scores) AS j
FROM item p
--> { j: { tags: (string | null)[] | null; scores: (number | null)[] } }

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

--# then to_jsonb() of a member row has nullable array elements
SELECT to_jsonb(a) AS member
FROM member a
--> { member: { id: number; name: string; handle: string; bio: string | null; born: string | null; home: { lat: number | null; lng: number | null } | null; links: (string | null)[]; settings: any; profile: any } }

--# then jsonb_agg() of an array column has nullable elements
SELECT jsonb_agg(p.scores) AS scores
FROM item p
--> { scores: (number | null)[][] | null }

--# then ARRAY() of the arrays a function returns has nullable elements
SELECT ARRAY(SELECT p FROM list_pairs() AS p) AS pairs, ARRAY(SELECT p[2] FROM list_pairs() AS p) AS seconds
--> { pairs: (number | null)[][]; seconds: (number | null)[] }

--# then array_remove() of NULL leaves no NULL elements
SELECT array_remove(p.tags, NULL) AS tags, array_remove(p.scores, NULL) AS scores
FROM item p
--> { tags: string[] | null; scores: number[] }

--# then a user function named array_remove() has nullable elements
SELECT array_remove(ARRAY[p.id > 1], NULL) AS flags
FROM item p
--> { flags: (boolean | null)[] }
