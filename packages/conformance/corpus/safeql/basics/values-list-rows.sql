--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL
);

--# when a VALUES list supplies rows
--# then standalone VALUES columns are named column1 and column2
VALUES (1, 'one'), (2, 'two')
--> { column1: number; column2: 'one' | 'two' }

--# then a NULL in one row makes column2 nullable
VALUES (1, 'one'), (2, NULL)
--> { column1: number; column2: 'one' | null }

--# then column aliases on VALUES in FROM name the columns
SELECT v.n, v.word FROM (VALUES (1, 'one'), (2, 'two')) AS v (n, word)
--> { n: number; word: 'one' | 'two' }

--# then first_name from a LEFT JOIN onto a WITH of VALUES is nullable
WITH wanted (id, label) AS (VALUES (1, 'first'), (2, 'second'))
SELECT w.label, m.first_name
FROM wanted w
LEFT JOIN member m ON m.id = w.id
--> { label: 'first' | 'second'; first_name: string | null }

--# then a column of integer, decimal and NULL comes back as a nullable string
SELECT v.x FROM (VALUES (1), (2.5), (NULL)) AS v (x)
--> { x: string | null }

--# then a VALUES list joined with USING gives score as a number
SELECT id, m.first_name, v.score
FROM member m
JOIN (VALUES (1, 10), (2, 20)) AS v (id, score) USING (id)
--> { id: number; first_name: string; score: number }

--# when a VALUES list has rows of different lengths
--# then the query fails with a VALUES length error
VALUES (1, 'one'), (2)
--> !! postgres-error: VALUES lists must all be the same length
