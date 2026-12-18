--# setup
CREATE TYPE item_status AS ENUM ('draft', 'published', 'archived');
CREATE DOMAIN positive_int AS int CHECK (VALUE > 0);

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY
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

CREATE VIEW published_item AS
  SELECT p.id, p.member_id, p.title, p.published_at, p.rating
  FROM item p
  WHERE p.status = 'published';

--# when jsonb_agg() collects built objects or rows
--# then a COALESCE default of '[]' drops null from the array type
SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'at', p.published_at) ORDER BY p.published_at DESC), '[]') AS page
FROM item p
WHERE p.status = 'published'
--> { page: { id: number; title: string; at: string | null }[] }

--# then rows of a LEFT JOIN view come back as nullable elements
SELECT a.id, jsonb_agg(pp) AS items
FROM member a
LEFT JOIN published_item pp ON pp.member_id = a.id
GROUP BY a.id
--> { id: number; items: ({ id: number; member_id: number; title: string; published_at: string | null; rating: number | null } | null)[] }

--# then a rating filtered by IS NOT NULL comes back as a number per group
SELECT p.member_id, jsonb_agg(jsonb_build_object('id', p.id, 'rating', p.rating)) AS rated
FROM item p
WHERE p.rating IS NOT NULL
GROUP BY p.member_id
HAVING max(p.rating) > 4
--> { member_id: number; rated: { id: number; rating: number }[] }

--# then the filtered rating is a number and the ungrouped array nullable
SELECT jsonb_agg(jsonb_build_object('id', p.id, 'rating', p.rating)) AS rated
FROM item p
WHERE p.rating IS NOT NULL
--> { rated: { id: number; rating: number }[] | null }

--# when jsonb_agg() runs over a window frame
--# then a frame with CURRENT ROW comes back as a non-null array
SELECT p.id, jsonb_agg(jsonb_build_object('id', p.id, 'views', p.views)) OVER (ORDER BY p.id ROWS BETWEEN 2 PRECEDING AND CURRENT ROW) AS recent
FROM item p
--> { id: number; recent: { id: number; views: number }[] }

--# then a frame without CURRENT ROW comes back as a nullable array
SELECT p.id, jsonb_agg(p.id) OVER (ORDER BY p.id ROWS BETWEEN 1 FOLLOWING AND 2 FOLLOWING) AS next_ids
FROM item p
--> { id: number; next_ids: number[] | null }

--# when jsonb_agg() collects rows per group or from a function
--# then to_jsonb() rows per group come back as an array of row objects
SELECT a.id, jsonb_agg(to_jsonb(p) ORDER BY p.id) AS items
FROM member a
JOIN item p ON p.member_id = a.id
GROUP BY a.id
--> { id: number; items: { id: number; member_id: number; editor_id: number | null; title: string; body: string | null; status: 'draft' | 'published' | 'archived'; tags: string[] | null; scores: number[]; views: number; rating: number | null; word_count: number | null; published_at: string | null; created_on: string; meta: any }[] }

--# then objects over generate_series() come back as a nullable array
SELECT jsonb_agg(jsonb_build_object('day', d.day)) AS days
FROM generate_series(1, 7) AS d(day)
--> { days: { day: number }[] | null }
--~ days is never null: generate_series(1, 7) gives jsonb_agg() seven rows
