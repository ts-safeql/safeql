--# setup

CREATE TABLE item (id int PRIMARY KEY, title text NOT NULL, note text, rating numeric);

CREATE TABLE tag (label text NOT NULL, alias text);

INSERT INTO item VALUES (1, 'Hat', 'Red', 4.5), (2, 'Mug', NULL, NULL);
INSERT INTO tag VALUES ('Hat', NULL), ('Red', 'Mug');

--# when a subquery inside JSON is a UNION
--# then the value has the type of both arms, nullable because it can be empty
SELECT
  jsonb_build_object(
    'name', (SELECT title FROM item UNION SELECT label FROM tag ORDER BY 1 LIMIT 1),
    'score', (SELECT rating FROM item WHERE id = 1 UNION ALL SELECT id FROM item LIMIT 1)
  ) AS j
--> { j: { name: string | null; score: number | null } }

--# then objects with different keys are a union of both shapes
SELECT
  to_jsonb(
    ARRAY(
      SELECT jsonb_build_object('id', id) FROM item
      UNION ALL
      SELECT jsonb_build_object('label', label) FROM tag
    )
  ) AS j
--> { j: ({ id: number } | { label: string })[] }

--# when ARRAY() inside JSON is a set operation
--# then the elements are nullable when either arm of a UNION is
SELECT
  to_jsonb(ARRAY(SELECT title FROM item UNION ALL SELECT label FROM tag)) AS names,
  to_jsonb(ARRAY(SELECT label FROM tag UNION ALL SELECT note FROM item)) AS notes
--> { names: string[]; notes: (string | null)[] }

--# then the elements of EXCEPT are nullable when its first arm is
SELECT
  to_jsonb(ARRAY(SELECT label FROM tag EXCEPT SELECT note FROM item)) AS labels,
  to_jsonb(ARRAY(SELECT note FROM item EXCEPT SELECT label FROM tag)) AS notes
--> { labels: string[]; notes: (string | null)[] }

--# then an arm can be another set operation or VALUES
SELECT
  to_jsonb(
    ARRAY((SELECT title FROM item UNION SELECT alias FROM tag) EXCEPT SELECT label FROM tag)
  ) AS names,
  to_jsonb(ARRAY(SELECT id FROM item UNION ALL VALUES (7), (8))) AS ids
--> { names: (string | null)[]; ids: number[] }

--# then a constant arm takes the type of the other arm
SELECT
  to_jsonb(ARRAY(SELECT '5' UNION ALL SELECT id FROM item)) AS ids,
  to_jsonb(ARRAY(SELECT title FROM item UNION ALL SELECT NULL)) AS titles
--> { ids: number[]; titles: (string | null)[] }

--# then text next to jsonb is parsed, so its elements are any
SELECT
  to_jsonb(
    ARRAY(SELECT jsonb_build_object('id', id) FROM item UNION ALL SELECT '{"other": 1}')
  ) AS parsed
--> { parsed: any[] }

--# when a subquery inside JSON is a list of VALUES
--# then it has the type of the rows, nullable when a row is
SELECT
  jsonb_build_object(
    'ids', ARRAY(VALUES (1), (2)),
    'names', ARRAY(VALUES ('Hat'), (NULL)),
    'first', (VALUES (1), (2) LIMIT 1)
  ) AS j
--> { j: { ids: number[]; names: (string | null)[]; first: number | null } }

--# when a WITH stands in front of the subquery
--# then the set operation has the type of its columns
SELECT
  to_jsonb(
    ARRAY(WITH noted AS (SELECT note FROM item) SELECT note FROM noted UNION SELECT label FROM tag)
  ) AS notes
--> { notes: (string | null)[] }

--# when a UNION in FROM has a plain NULL
--# then its value inside JSON keeps the type of the other arm
SELECT to_jsonb(u.name) AS name FROM (SELECT title FROM item UNION ALL SELECT NULL) u (name)
--> { name: string | null }
