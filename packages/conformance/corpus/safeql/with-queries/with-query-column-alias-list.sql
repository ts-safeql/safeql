--# setup
CREATE TABLE item (
  id integer PRIMARY KEY,
  member_id integer NOT NULL,
  title text NOT NULL
);

INSERT INTO item VALUES (1, 99, 'Draft');

--# when a WITH query has a column alias list
--# then the aliases rename every column
WITH totals (writer, item_count) AS (
  SELECT member_id, count(*) FROM item GROUP BY member_id
)
SELECT writer, item_count FROM totals
--> { writer: number; item_count: string }

--# then a short alias list renames only the leading columns
WITH named (writer) AS (
  SELECT member_id, title FROM item
)
SELECT writer, title FROM named
--> { writer: number; title: string }

--# then a star over the WITH query returns the aliased names
WITH renamed (item, headline) AS (
  SELECT id, title FROM item
)
SELECT * FROM renamed
--> { item: number; headline: string }

--# when a column alias list renames a body with two columns of one name
--# then each alias takes the type and nullability of its own column
WITH pair (item_id, parent_id) AS (
  SELECT a.id, b.id FROM item a LEFT JOIN item b ON b.id = a.member_id
)
SELECT item_id, parent_id FROM pair
--> { item_id: number; parent_id: number | null }

--# then a short alias list renames the first, and the second keeps its name
WITH pair (item_id) AS (
  SELECT a.id, b.title FROM item a LEFT JOIN item b ON b.id = a.member_id
)
SELECT item_id, title FROM pair
--> { item_id: number; title: string | null }
