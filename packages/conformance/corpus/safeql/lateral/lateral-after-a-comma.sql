--# setup
CREATE TABLE item (
  id integer PRIMARY KEY,
  name text NOT NULL
);

--# when a LATERAL subquery after a comma reads a column of the item before it
--# then the column it returns under the same name stays non-null
SELECT d.id
FROM item r, LATERAL (SELECT id) d
--> { id: number }

--# then a later item with a column of that name does not hide it
SELECT d.label
FROM item r, LATERAL (SELECT name AS label) d, item n
--> { label: string }
