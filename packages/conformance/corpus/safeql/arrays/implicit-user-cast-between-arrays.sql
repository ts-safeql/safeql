--# options {"arrayElements":"strict"}

--# setup
CREATE FUNCTION blank_names(int[]) RETURNS text[]
  LANGUAGE sql AS $$ SELECT ARRAY[NULL::text] $$;
CREATE CAST (int[] AS text[]) WITH FUNCTION blank_names(int[]) AS IMPLICIT;

--# when an implicit user cast turns an array into the type of the other arrays
--# then the elements are nullable
SELECT
  CASE WHEN true THEN ARRAY[1] ELSE ARRAY['a'::text] END AS picked,
  COALESCE(ARRAY[1], ARRAY['a'::text]) AS first
--> { picked: (string | null)[] | null; first: (string | null)[] }
--~ picked is never null: the user cast returns an array

--# then the elements of a UNION are nullable
SELECT ARRAY[1] AS names UNION ALL SELECT ARRAY['a'::text]
--> { names: (string | null)[] | null }
--~ names is never null: the user cast returns an array

--# then arrays of one type keep their elements
SELECT CASE WHEN true THEN ARRAY[1] ELSE ARRAY[2] END AS ids
--> { ids: number[] }
