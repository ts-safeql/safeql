--# setup
CREATE TABLE item (
  id integer PRIMARY KEY,
  member_id integer NOT NULL,
  title text NOT NULL
);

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
