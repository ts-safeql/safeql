--# setup
CREATE FUNCTION upper(integer) RETURNS SETOF integer
  LANGUAGE sql AS $$ VALUES (1), (2), (3) $$;
CREATE FUNCTION lower(integer) RETURNS SETOF integer
  LANGUAGE sql AS $$ SELECT 1 WHERE false $$;

--# when a user function named upper() returns a set
--# then generate_series() beside it is padded with NULL
SELECT generate_series(1, 2) AS n, upper(1) AS mine, upper('a'::text) AS builtin
--> { n: number | null; mine: number | null; builtin: string }
--~ mine is never null: the user function returns numbers

--# when a user function named lower() returns no row
--# then a subquery calling it returns NULL
SELECT (SELECT lower(1) IS NULL) AS mine, (SELECT lower('A'::text) IS NULL) AS builtin
--> { mine: boolean | null; builtin: boolean }
