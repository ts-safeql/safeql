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
CREATE FUNCTION count(boolean) RETURNS bigint
  LANGUAGE sql AS $$ SELECT 1::bigint $$;
CREATE AGGREGATE sum(text) (sfunc = textcat, stype = text);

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

--# when HAVING calls a user function named count()
--# then it proves no row, so max() of a not-null column is nullable
SELECT max(title) AS top FROM item WHERE id < 0 HAVING count(true) > 0
--> { top: string | null }

--# then the built-in count() in HAVING proves a row, so max() is non-null
SELECT max(title) AS top FROM item WHERE id < 0 HAVING pg_catalog.count(true) > 0
--> { top: string }

--# when a user aggregate named sum() takes another type
--# then sum() of an integer is the built-in and gives one row with no GROUP BY
SELECT (SELECT sum(id) IS NULL FROM item WHERE id < 0) AS builtin
--> { builtin: boolean }

--# then sum() of text is the user aggregate and is nullable
SELECT sum(title) AS joined FROM item WHERE id > $1
--> { joined: string | null }
