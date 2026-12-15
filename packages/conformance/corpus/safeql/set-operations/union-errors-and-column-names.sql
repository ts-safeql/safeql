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
--# then the column names come from the first arm
SELECT email AS contact, id AS key FROM member
UNION ALL
SELECT sku AS other_name, id AS other_key FROM item
--> { contact: string; key: number }
