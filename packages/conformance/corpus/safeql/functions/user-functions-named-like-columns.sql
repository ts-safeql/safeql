--# setup
CREATE TABLE item (
  id int PRIMARY KEY,
  title text NOT NULL
);

INSERT INTO item VALUES (1, 'lamp');

CREATE FUNCTION title(item) RETURNS integer
  LANGUAGE sql AS $$ SELECT 5 $$;
CREATE FUNCTION id(text) RETURNS text
  LANGUAGE sql AS $$ SELECT NULL::text $$;

--# when a user function named like a column takes the row
--# then f(row) calls it instead of reading the column
SELECT
  (SELECT json_build_object('t', title(i)) FROM item i LIMIT 1) AS called,
  (SELECT json_build_object('t', i.title) FROM item i LIMIT 1) AS stored
--> { called: { t: number | null } | null; stored: { t: string } | null }
--~ called is never null: item has a row
--~ stored is never null: item has a row

--# when a user function named like a column takes another type
--# then f(row) reads the column
SELECT (SELECT json_build_object('t', id(i)) FROM item i LIMIT 1) AS read
--> { read: { t: number | null } | null }
--~ read is never null: item has a row

--# then a row of a subquery reads the column too
SELECT json_build_object('t', id(d)) AS read FROM (SELECT 1 AS id) d
--> { read: { t: number | null } }
