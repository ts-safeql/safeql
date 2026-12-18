--# setup
CREATE TABLE seat (
  id integer PRIMARY KEY
);

CREATE TABLE team (
  id integer PRIMARY KEY
);

INSERT INTO seat VALUES (1), (2), (3);
INSERT INTO team VALUES (3);

--# when EXISTS reads a query with an aggregate outside its select list
--# then the joined id is nullable with the aggregate in ORDER BY
SELECT t.id
FROM seat s
LEFT JOIN team t ON t.id = s.id
WHERE EXISTS (SELECT 1 FROM team u WHERE u.id = t.id ORDER BY count(*))
--> { id: number | null }

--# then the joined id is nullable with the aggregate in DISTINCT ON
SELECT t.id
FROM seat s
LEFT JOIN team t ON t.id = s.id
WHERE EXISTS (SELECT DISTINCT ON (count(*)) 1 FROM team u WHERE u.id = t.id)
--> { id: number | null }

--# then the joined id is nullable with the aggregate in a WINDOW definition
SELECT t.id
FROM seat s
LEFT JOIN team t ON t.id = s.id
WHERE EXISTS (SELECT 1 FROM team u WHERE u.id = t.id WINDOW w AS (PARTITION BY count(*)))
--> { id: number | null }

--# when EXISTS reads a query with only FROM and WHERE
--# then the joined id is a non-null number, as a found row passed the WHERE
SELECT t.id
FROM seat s
LEFT JOIN team t ON t.id = s.id
WHERE EXISTS (SELECT 1 FROM team u WHERE u.id = t.id)
--> { id: number }
