--# setup

CREATE TABLE item (
  id integer PRIMARY KEY,
  name text NOT NULL,
  labels text[] NOT NULL,
  scores integer[],
  ends_at timestamptz
);

--# when unnest() of an array column is called in FROM
--# then unnest() of a not-null text[] column gives non-null text
SELECT e.id, label FROM item e, unnest(e.labels) AS label
--> { id: number; label: string }

--# then the WITH ORDINALITY position comes back as a bigint string
SELECT e.id, u.label, u.pos FROM item e, unnest(e.labels) WITH ORDINALITY AS u (label, pos)
--> { id: number; label: string; pos: string }

--# when several sets are zipped in FROM
--# then unnest() of two arrays gives nullable columns
SELECT u.label, u.score FROM item e, unnest(e.labels, e.scores) AS u (label, score)
--> { label: string | null; score: number | null }

--# then the WITH ORDINALITY position of two arrays is never padded
SELECT u.label, u.pos FROM item e, unnest(e.labels, e.scores) WITH ORDINALITY AS u (label, score, pos)
--> { label: string | null; pos: string }

--# then ROWS FROM of two functions gives nullable columns
SELECT t.a, t.b FROM ROWS FROM (generate_series(1, 3), unnest(ARRAY['x', 'y'])) AS t (a, b)
--> { a: number | null; b: string | null }
--~ a is never null: generate_series(1, 3) is the longer set, so only b is padded

--# then the ROWS FROM ordinality column comes back as a bigint string
SELECT t.a, t.b, t.i FROM ROWS FROM (generate_series(1, 2), generate_series(1, 5)) WITH ORDINALITY AS t (a, b, i)
--> { a: number | null; b: number | null; i: string }
--~ b is never null: generate_series(1, 5) is the longer set, so only a is padded

--# when unnest() is left joined LATERAL
--# then the unnested column is nullable with ON true
SELECT e.name, s.score
FROM item e
LEFT JOIN LATERAL unnest(e.scores) AS s (score) ON true
--> { name: string; score: number | null }

--# then the unnested column is nullable with an ON condition
SELECT e.name, l.label
FROM item e
LEFT JOIN LATERAL unnest(e.labels) AS l (label) ON l.label LIKE 'x%'
--> { name: string; label: string | null }

--# when generate_subscripts() is called in FROM
--# then the subscript is a number and the indexed element is nullable
SELECT e.id, i, e.labels[i] AS label FROM item e, generate_subscripts(e.labels, 1) AS i
--> { id: number; i: number; label: string | null }

--# when a WITH query over unnest() is left joined and counted
--# then the count() of unnested labels comes back as a bigint string
WITH labels AS (
  SELECT e.id, l FROM item e, unnest(e.labels) AS l
)
SELECT e.name, count(labels.l) AS label_count
FROM item e
LEFT JOIN labels ON labels.id = e.id
GROUP BY e.name
--> { name: string; label_count: string }

--# when unnest() in FROM takes an ARRAY[] constructor
--# then a NULL element in the literal makes the column nullable
SELECT x FROM unnest(ARRAY[1, NULL, 3]) AS x
--> { x: number | null }

--# then an element from a nullable column makes the column nullable
SELECT x FROM item e, unnest(ARRAY[e.ends_at]) AS x
--> { x: Date | null }
