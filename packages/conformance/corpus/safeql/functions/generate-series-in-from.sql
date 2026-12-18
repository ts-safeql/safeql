--# setup

CREATE TABLE item (
  id integer PRIMARY KEY,
  name text NOT NULL,
  starts_at timestamptz NOT NULL
);

--# when generate_series() is called in FROM
--# then integer bounds give a number column
SELECT n FROM generate_series(1, 10) AS n
--> { n: number }

--# then a column alias renames the integer column
SELECT g.n FROM generate_series(1, 10) AS g (n)
--> { n: number }

--# then timestamptz bounds give a Date column
SELECT day FROM generate_series(now(), now() + interval '7 days', interval '1 day') AS day
--> { day: Date }

--# then numeric bounds give a string column
SELECT x FROM generate_series(0.5, 2.5, 0.5) AS x
--> { x: string }

--# then the WITH ORDINALITY column comes back as a bigint string
SELECT n, ord FROM generate_series(10, 30, 10) WITH ORDINALITY AS t (n, ord)
--> { n: number; ord: string }

--# then an unaliased call gives a column named generate_series
SELECT generate_series FROM generate_series(1, 3)
--> { generate_series: number }

--# then over a left joined table only the min() column is nullable
WITH days AS (
  SELECT d::date AS day FROM generate_series(now(), now() + interval '6 days', interval '1 day') AS d
)
SELECT days.day, count(e.id) AS items, min(e.name) AS min_item_name
FROM days
LEFT JOIN item e ON e.starts_at::date = days.day
GROUP BY days.day
--> { day: Date; items: string; min_item_name: string | null }

--# then a series WITH query cross joined to a table gives a number column
WITH hours AS (SELECT h FROM generate_series(0, 23) AS h)
SELECT e.name, hours.h FROM item e CROSS JOIN hours
--> { name: string; h: number }

--# then a NULL upper bound gives a non-null number column
SELECT n FROM generate_series(1, NULL::integer) AS n
--> { n: number }
