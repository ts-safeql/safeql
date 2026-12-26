--# setup

CREATE TABLE team (name text);

CREATE TABLE item (id int PRIMARY KEY, title text NOT NULL, rating numeric);

CREATE TABLE tag (label text NOT NULL);

CREATE VIEW item_rating AS SELECT rating FROM item;

INSERT INTO team VALUES ('Hat'), (NULL);
INSERT INTO item VALUES (1, 'Hat', 4.5), (2, 'Mug', NULL);
INSERT INTO tag VALUES ('Hat');

--# when a subquery inside JSON selects a star of one column
--# then the value is that column, nullable because the subquery can be empty
WITH latest AS (SELECT id FROM item ORDER BY id DESC LIMIT 1)
SELECT
  jsonb_build_object(
    'team', (SELECT t.* FROM team t WHERE t.name = 'Hat' LIMIT 1),
    'item', (SELECT * FROM latest)
  ) AS j
--> { j: { team: string | null; item: number | null } }

--# then a constant default takes the type of the column
SELECT
  i.id,
  json_build_object('rating', COALESCE((SELECT * FROM item_rating LIMIT 1), '0')) AS j
FROM item i
--> { id: number; j: { rating: number } }

--# then a JSON column keeps its own fields
SELECT
  i.id,
  (
    SELECT d.*
    FROM (SELECT jsonb_build_object('title', n.title) AS doc FROM item n WHERE n.id = i.id + 1) d
  ) AS next
FROM item i
--> { id: number; next: { title: string } | null }

--# when ARRAY() inside JSON selects a star of one column
--# then the elements are the values of that column
SELECT
  array_to_json(
    ARRAY(SELECT r.* FROM jsonb_to_recordset('[{"v": 1.5}, {"v": null}]') r(v numeric))
  ) AS rows,
  to_jsonb(ARRAY(SELECT g.* FROM generate_series(1, 2) g)) AS series
--> { rows: (number | null)[]; series: number[] }

--# then the elements are nullable for a column of the joined side
SELECT
  to_json(
    ARRAY(
      SELECT l.* FROM item i LEFT JOIN (SELECT label FROM tag) l ON l.label = i.title
    )
  ) AS labels
--> { labels: (string | null)[] }
