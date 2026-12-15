--# setup

CREATE TABLE member (
  id int PRIMARY KEY,
  name text NOT NULL,
  nickname text,
  tags text[],
  settings jsonb NOT NULL
);

--# when a CASE or COALESCE can return a JSON null
--# then the JSON null stays in the type through subqueries and other defaults
SELECT
  s.latest,
  coalesce(s.latest, '{}') AS defaulted,
  jsonb_build_object('latest', s.latest) AS nested
FROM (
  SELECT coalesce(CASE WHEN m.id > 1 THEN jsonb_build_object('name', m.name) END, 'null'::jsonb) AS latest
  FROM member m
) s
--> { latest: { name: string } | null; defaulted: { name: string } | null; nested: { latest: { name: string } | null } }

--# then nothing after the JSON null is typed, as COALESCE never reaches it
SELECT coalesce('null'::jsonb, jsonb_build_object('name', m.name)) AS latest
FROM member m
--> { latest: null }

--# then an empty object default makes the keys of every object optional
SELECT coalesce(
  CASE WHEN m.id = 1 THEN jsonb_build_object('a', m.id) WHEN m.id = 2 THEN jsonb_build_object('b', m.id) END,
  '{}'
) AS latest,
CASE WHEN m.id = 1 THEN jsonb_build_object('a', m.id) WHEN m.id = 2 THEN '{}' ELSE 'null' END AS picked
FROM member m
--> { latest: { a?: number } | { b?: number }; picked: { a?: number } | null }

--# then ABSENT ON NULL leaves the key out, as it does for SQL NULL
SELECT JSON_OBJECT('name': m.name, 'settings': m.settings ABSENT ON NULL) AS j
FROM member m
--> { j: { name: string; settings?: any } }

--# when an untyped constant is a default for a value that is not JSON
--# then '{}' is an empty array next to an array, and text next to text
SELECT jsonb_build_object(
  'tags', coalesce(m.tags, '{}'),
  'nickname', CASE WHEN m.id > 1 THEN m.nickname ELSE '{}' END
) AS j
FROM member m
--> { j: { tags: string[]; nickname: string | null } }

--# then 'null' is text next to text
SELECT jsonb_build_object(
  'size', CASE WHEN m.id > 2 THEN CASE WHEN m.id > 1 THEN 'x' ELSE 'y' END ELSE 'null' END
) AS j
FROM member m
--> { j: { size: 'x' | 'y' | 'null' } }

--# then an empty array adds nothing to the type of the other array
SELECT jsonb_build_object('names', coalesce(ARRAY(SELECT m.nickname FROM member m), '{}')) AS j
--> { j: { names: (string | null)[] } }

--# then the constant keeps its own NULL elements
SELECT jsonb_build_object('tags', coalesce(m.tags, '{a,NULL}')) AS j
FROM member m
--> { j: { tags: string[] | (string | null)[] } }
