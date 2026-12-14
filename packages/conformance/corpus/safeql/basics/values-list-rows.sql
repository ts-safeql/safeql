--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL
);

--# when a VALUES list supplies rows
--# then a column of integer, decimal and NULL comes back as a nullable string
SELECT v.x FROM (VALUES (1), (2.5), (NULL)) AS v (x)
--> { x: string | null }

--# when a VALUES list has rows of different lengths
--# then the query fails with a VALUES length error
VALUES (1, 'one'), (2)
--> !! postgres-error: VALUES lists must all be the same length
