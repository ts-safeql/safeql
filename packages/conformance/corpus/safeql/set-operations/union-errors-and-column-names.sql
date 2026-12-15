--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  email text NOT NULL
);

CREATE TABLE item (
  id integer PRIMARY KEY,
  sku text NOT NULL
);

CREATE TABLE request (
  placed_at timestamptz
);

--# when UNION arms are lined up column by column
--# then the query fails because the arms have different column counts
SELECT id, email FROM member
UNION
SELECT id FROM item
--> !! postgres-error: each UNION query must have the same number of columns

--# then the query fails because integer and timestamptz arms do not match
SELECT id FROM member
UNION
SELECT placed_at FROM request
--> !! postgres-error: UNION types integer and timestamp with time zone cannot be matched

--# then the column names come from the first arm
SELECT email AS contact, id AS key FROM member
UNION ALL
SELECT sku AS other_name, id AS other_key FROM item
--> { contact: string; key: number }

--# then an unnamed column is named ?column?
SELECT 1 UNION SELECT 2
--> { '?column?': number }
