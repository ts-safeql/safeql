--# setup
CREATE TABLE post (
  id integer PRIMARY KEY,
  tags text[] NOT NULL
);

--# when an aggregate returns one of the arrays it is given
--# then an array column keeps its assumed elements
SELECT max(tags) AS largest, min(tags) AS smallest, any_value(tags) AS picked FROM post
--> { largest: string[] | null; smallest: string[] | null; picked: string[] | null }

--# then an array with a NULL element keeps it
SELECT
  max(ARRAY[NULL, id]) AS largest,
  min(ARRAY[id, NULL]) AS smallest,
  any_value(ARRAY[NULL, id]) AS picked
FROM post
--> { largest: (number | null)[] | null; smallest: (number | null)[] | null; picked: (number | null)[] | null }

--# when a window function returns one of the arrays it is given
--# then an array column keeps its assumed elements
SELECT
  first_value(tags) OVER w AS first,
  last_value(tags) OVER w AS last,
  nth_value(tags, 2) OVER w AS nth,
  lag(tags) OVER w AS previous,
  lead(tags, 1, tags) OVER w AS next
FROM post
WINDOW w AS (ORDER BY id)
--> { first: string[]; last: string[]; nth: string[] | null; previous: string[] | null; next: string[] }

--# then an array with a NULL element keeps it
SELECT
  first_value(ARRAY[NULL, id]) OVER w AS first,
  last_value(ARRAY[NULL, id]) OVER w AS last,
  nth_value(ARRAY[NULL, id], 2) OVER w AS nth,
  lag(ARRAY[NULL, id]) OVER w AS previous,
  lead(ARRAY[NULL, id]) OVER w AS next
FROM post
WINDOW w AS (ORDER BY id)
--> { first: (number | null)[]; last: (number | null)[]; nth: (number | null)[] | null; previous: (number | null)[] | null; next: (number | null)[] | null }

--# then the default of lag() and lead() gives its elements too
SELECT
  lag(tags, 1, ARRAY[NULL::text]) OVER w AS previous,
  lead(tags, 1, ARRAY[NULL::text]) OVER w AS next
FROM post
WINDOW w AS (ORDER BY id)
--> { previous: (string | null)[]; next: (string | null)[] }
