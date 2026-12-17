--# setup
CREATE FUNCTION unnest(int[], int[]) RETURNS SETOF record
  LANGUAGE sql AS $$ VALUES (1, 2, NULL::int), (4, 5, 6) $$;

--# when ROWS FROM defines the columns of a user function named unnest()
--# then each defined column can be null
SELECT u.c FROM ROWS FROM (unnest(ARRAY[1], ARRAY[2]) AS (a int, b int, c int)) WITH ORDINALITY AS u (a, b, c, n)
--> { c: number | null }
