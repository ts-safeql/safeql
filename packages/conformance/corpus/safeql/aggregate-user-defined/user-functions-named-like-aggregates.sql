--# setup
CREATE TABLE item (
  id int PRIMARY KEY,
  title text NOT NULL
);

INSERT INTO item VALUES (1, 'lamp'), (2, 'desk');

CREATE FUNCTION array_agg(integer) RETURNS integer[]
  LANGUAGE sql AS $$ SELECT ARRAY[1] $$;
CREATE FUNCTION count(integer) RETURNS SETOF bigint
  LANGUAGE sql AS $$ SELECT generate_series(1, $1) $$;

--# when a user function named array_agg() matches the arguments exactly
--# then a subquery calling it is not an aggregate query and can return no row
SELECT
  (SELECT coalesce(cardinality(array_agg(1)), 0) FROM item WHERE id < 0) AS mine,
  (SELECT coalesce(cardinality(public.array_agg(1)), 0) FROM item WHERE id < 0) AS qualified,
  (SELECT coalesce(cardinality(pg_catalog.array_agg(1)), 0) FROM item WHERE id < 0) AS builtin
--> { mine: number | null; qualified: number | null; builtin: number }

--# when a user function named count() returns a set
--# then a subquery calling it can return no row
SELECT (SELECT count(0) IS NULL) AS mine, (SELECT pg_catalog.count(0) IS NULL) AS builtin
--> { mine: boolean | null; builtin: boolean }

--# then generate_series() beside it is padded with NULL
SELECT generate_series(1, 1) AS n, count(id) AS counted FROM item WHERE id = 2
--> { n: number | null; counted: string | null }
--~ counted is never null: the user function returns numbers

--# when no user function named count() matches the arguments exactly
--# then count() is the built-in aggregate, not a set-returning call
SELECT generate_series(1, 2) AS n, count(title) AS counted FROM item
--> { n: number; counted: string }
