--# setup
CREATE TABLE item (
  id integer PRIMARY KEY
);

CREATE TABLE note (
  id integer PRIMARY KEY,
  item_id integer NOT NULL REFERENCES item (id),
  score integer
);

CREATE TABLE tag (
  id integer PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE item_tag (
  item_id integer NOT NULL REFERENCES item (id),
  tag_id integer NOT NULL REFERENCES tag (id),
  PRIMARY KEY (item_id, tag_id)
);

--# when a WITH query aggregates over a LEFT JOIN
--# then count() comes back as a string and max() is nullable
WITH per_item AS (
  SELECT p.id, count(c.id) AS notes, max(c.score) AS best
  FROM item p
  LEFT JOIN note c ON c.item_id = p.id
  GROUP BY p.id
)
SELECT id, notes, best FROM per_item
--> { id: number; notes: string; best: number | null }

--# then COALESCE over a filtered array_agg() is a non-null string array
WITH tag_lists AS (
  SELECT p.id, array_agg(t.name) FILTER (WHERE t.name IS NOT NULL) AS tags
  FROM item p
  LEFT JOIN item_tag pt ON pt.item_id = p.id
  LEFT JOIN tag t ON t.id = pt.tag_id
  GROUP BY p.id
)
SELECT id, coalesce(tags, '{}') AS tags FROM tag_lists
--> { id: number; tags: string[] }

--# when a WITH query aggregates without GROUP BY
--# then array_agg() with DISTINCT or FILTER is nullable
WITH x AS (
  SELECT
    array_agg(DISTINCT c.item_id) AS col1,
    array_agg(DISTINCT c.item_id) FILTER (WHERE c.score > 10) AS col2
  FROM note c
)
SELECT x.col1, x.col2 FROM x
--> { col1: number[] | null; col2: number[] | null }
