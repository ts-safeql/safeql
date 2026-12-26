--# setup
CREATE TABLE note (
  id integer PRIMARY KEY,
  title text NOT NULL,
  search tsvector NOT NULL,
  draft_search tsvector,
  settings jsonb NOT NULL,
  draft_settings jsonb,
  filter jsonpath NOT NULL
);

CREATE TABLE item (
  id integer PRIMARY KEY,
  location point NOT NULL,
  destination point,
  route path NOT NULL,
  available daterange NOT NULL,
  address inet NOT NULL
);

INSERT INTO note VALUES (1, 'a', 'cat', 'cat', '{"size": 1}', '{"size": 1}', '$.size');
INSERT INTO item VALUES (1, '(1,2)', '(3,4)', '[(0,0)]', '[2024-01-01,2024-02-01)', '10.0.0.1');

--# when both operands of a built-in operator are non-null
--# then a text search match and a prefix test are non-null booleans
SELECT
  search @@ to_tsquery('english', 'cat') AS matches,
  search @@ !!to_tsquery('english', 'dog') AS excluded,
  title @@ 'cat' AS title_matches,
  title ^@ 'a' AS starts
FROM note
--> { matches: boolean; excluded: boolean; title_matches: boolean; starts: boolean }

--# then the distance and the equality of two points are non-null
SELECT location <-> point(1, 2) AS distance, location <-> route AS detour, location ~= '(1,2)' AS same FROM item
--> { distance: number; detour: number; same: boolean }

--# then range and network tests are non-null booleans
SELECT
  available -|- '[2024-02-01,2024-03-01)' AS adjacent,
  available &< '[2024-02-01,2024-03-01)' AS ends_before,
  available &> '[2024-02-01,2024-03-01)' AS starts_after,
  address <<= '10.0.0.0/8' AS inside,
  address >>= '10.0.0.1' AS around
FROM item
--> { adjacent: boolean; ends_before: boolean; starts_after: boolean; inside: boolean; around: boolean }

--# when WHERE requires a match or a distance
--# then the searched column is non-null
SELECT draft_search FROM note WHERE draft_search @@ to_tsquery('english', 'cat')
--> { draft_search: string }

--# then a point within a distance is non-null
SELECT destination::text AS place FROM item WHERE destination <-> point(1, 2) < 10
--> { place: string }

--# then a document matched with a JSON path is non-null
SELECT draft_settings::text AS document
FROM note
WHERE draft_settings @@ '$.size == 1' OR draft_settings @? '$.color'
--> { document: string }

--# when the operator can return NULL for non-null operands
--# then the distance between two paths is nullable
SELECT
  route <-> route AS to_itself,
  route <-> '[(1,1)]' AS to_literal,
  coalesce(route, route) <-> '[(1,1)]'::path AS to_cast
FROM item
--> { to_itself: number | null; to_literal: number | null; to_cast: number | null }

--# then a match of a document with a JSON path is nullable
SELECT
  settings @@ filter AS by_column,
  settings @@ ANY (ARRAY['$.size'::jsonpath]) AS by_array,
  settings @@ ANY (SELECT n.filter FROM note n) AS by_query
FROM note
--> { by_column: boolean | null; by_array: boolean | null; by_query: boolean | null }
