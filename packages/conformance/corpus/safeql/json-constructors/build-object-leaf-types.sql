--# setup

CREATE TYPE item_status AS ENUM ('draft', 'published', 'archived');
CREATE DOMAIN handle AS text CHECK (VALUE ~ '^[a-z0-9_]+$');
CREATE DOMAIN positive_int AS int CHECK (VALUE > 0);
CREATE TYPE geo AS (lat double precision, lng double precision);
CREATE DOMAIN yes_no AS boolean;
CREATE DOMAIN score_list AS int[];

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
  flagged boolean NOT NULL DEFAULT false,
  pinned yes_no,
  ratings score_list,
  raw_body text,
  sent_at timetz
);

INSERT INTO note (parent_id, likes, pinned, ratings, raw_body, sent_at) VALUES (NULL, NULL, NULL, NULL, '"hi"', NULL);

CREATE VIEW published_item AS
  SELECT p.id, p.published_at, p.rating
  FROM item p
  WHERE p.status = 'published';

--# when table columns are leaves of a built object
--# then plain column leaves are typed like the columns
SELECT jsonb_build_object('id', a.id, 'name', a.name, 'bio', a.bio) AS card
FROM member a
--> { card: { id: number; name: string; bio: string | null } }

--# then date and timestamp leaves come back as strings
SELECT json_build_object('born', a.born, 'published', p.published_at, 'created', p.created_on) AS dates
FROM item p
JOIN member a ON a.id = p.member_id
--> { dates: { born: string | null; published: string | null; created: string } }

--# then bigint, numeric and domain leaves come back as numbers
SELECT jsonb_build_object('views', p.views, 'rating', p.rating, 'words', p.word_count) AS stats
FROM item p
--> { stats: { views: number; rating: number | null; words: number | null } }

--# then an enum leaf comes back as the union of the enum labels
SELECT jsonb_build_object('status', p.status) AS state
FROM item p
--> { state: { status: 'draft' | 'published' | 'archived' } }

--# then array column leaves come back as typed arrays
SELECT jsonb_build_object('tags', p.tags, 'scores', p.scores, 'links', a.links) AS lists
FROM item p
JOIN member a ON a.id = p.member_id
--> { lists: { tags: string[] | null; scores: number[]; links: string[] } }

--# then a composite leaf comes back as a nullable object
SELECT jsonb_build_object('home', a.home) AS place
FROM member a
--> { place: { home: { lat: number | null; lng: number | null } | null } }

--# then json and jsonb leaves come back as any
SELECT jsonb_build_object('settings', a.settings, 'profile', a.profile, 'meta', p.meta) AS raw
FROM item p
JOIN member a ON a.id = p.member_id
--> { raw: { settings: any; profile: any; meta: any } }

--# when expressions are leaves of a built object
--# then a cast leaf is typed by the target type
SELECT jsonb_build_object(
  'views', p.views::text,
  'rating', p.rating::float8,
  'day', p.published_at::date,
  'status', p.status::text
) AS j
FROM item p
--> { j: { views: string; rating: number | null; day: string | null; status: string } }

--# then a CASE leaf is typed as the union of the branches
SELECT jsonb_build_object(
  'label', CASE WHEN p.rating IS NULL THEN 'unrated' WHEN p.rating >= 4 THEN 'good' ELSE 'rated' END,
  'score', CASE WHEN p.rating IS NULL THEN NULL ELSE p.rating END
) AS j
FROM item p
--> { j: { label: 'unrated' | 'good' | 'rated'; score: number | null } }

--# then an untyped NULL is any and NULL::text is a nullable string
SELECT jsonb_build_object('a', NULL, 'b', 'null'::jsonb, 'c', NULL::text, 'd', 'null'::json) AS j
--> { j: { a: any; b: any; c: string | null; d: any } }

--# then ARRAY[] leaves are typed by the elements
SELECT jsonb_build_object('ids', ARRAY[p.id, p.member_id, p.editor_id], 'empty', ARRAY[]::text[]) AS j
FROM item p
--> { j: { ids: (number | null)[]; empty: string[] } }

--# when view columns are leaves of a built object
--# then view column leaves are typed like the base table columns
SELECT jsonb_build_object('id', pp.id, 'rating', pp.rating, 'at', pp.published_at) AS j
FROM published_item pp
--> { j: { id: number; rating: number | null; at: string | null } }

--# when operators, functions and literals are leaves of a built object
--# then a comparison on a nullable column is a nullable boolean leaf
SELECT jsonb_build_object('flagged', c.flagged, 'reply', c.parent_id IS NOT NULL, 'liked', c.likes > 0) AS j
FROM note c
--> { j: { flagged: boolean; reply: boolean; liked: boolean | null } }

--# then a concatenation of NOT NULL text columns is a string leaf
SELECT jsonb_build_object('label', a.name || ' (@' || a.handle || ')') AS j
FROM member a
--> { j: { label: string } }

--# then upper(), length() and age() leaves are nullable on nullable input
SELECT jsonb_build_object('upper', upper(a.name), 'len', length(a.bio), 'age', age(a.born)) AS j
FROM member a
--> { j: { upper: string; len: number | null; age: string | null } }

--# then COALESCE with a default makes the leaf non-null
SELECT jsonb_build_object('name', a.name, 'bio', coalesce(a.bio, ''), 'born', coalesce(a.born, '1970-01-01')) AS j
FROM member a
--> { j: { name: string; bio: string; born: string } }

--# then string, number, boolean and date literals are typed by kind
SELECT jsonb_build_object('s', 'text', 'i', 42, 'f', 1.5, 'b', false, 'd', DATE '2024-01-01') AS j
--> { j: { s: 'text'; i: number; f: number; b: boolean; d: string } }

--# when domain values are leaves of a built object
--# then a boolean domain is a boolean and an array domain is an array
SELECT jsonb_build_object('pinned', c.pinned, 'ratings', c.ratings) AS j
FROM note c
--> { j: { pinned: boolean | null; ratings: number[] | null } }

--# then to_jsonb() of a domain value is typed like its base type
SELECT to_jsonb(a.handle) AS handle, to_jsonb(p.word_count) AS words
FROM item p
JOIN member a ON a.id = p.member_id
--> { handle: string; words: number | null }

--# when time values are leaves of a built object
--# then timestamptz and timetz values come back as strings
SELECT jsonb_build_object('published', p.published_at, 'sent', c.sent_at) AS j
FROM item p
CROSS JOIN note c
--> { j: { published: string | null; sent: string | null } }

--# then a timestamptz aggregated into JSON is an array of strings
SELECT json_agg(p.published_at) AS times FROM item p
--> { times: (string | null)[] | null }

--# when text cast to json is a leaf of a built object
--# then the leaf is any JSON value
SELECT json_build_object('body', c.raw_body::json) AS j FROM note c
--> { j: { body: any } }

--# then a jsonb cast is any JSON value too
SELECT jsonb_build_object('body', c.raw_body::jsonb) AS j FROM note c
--> { j: { body: any } }

--# when WHERE narrows a column that is a leaf of a built object
--# then the leaf is non-null
SELECT jsonb_build_object('bio', a.bio) AS j FROM member a WHERE a.bio IS NOT NULL
--> { j: { bio: string } }

--# then json_agg() of the column holds only strings
SELECT json_agg(a.bio) AS bios FROM member a WHERE a.bio IS NOT NULL
--> { bios: string[] | null }

--# then max() of the column outside json_agg() is nullable with no GROUP BY
SELECT jsonb_build_object('longest', max(a.bio)) AS j FROM member a WHERE a.bio IS NOT NULL
--> { j: { longest: string | null } }

--# then max() of the column per group is non-null
SELECT jsonb_build_object('longest', max(a.bio)) AS j FROM member a WHERE a.bio IS NOT NULL GROUP BY a.name
--> { j: { longest: string } }
