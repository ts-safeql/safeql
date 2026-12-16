--# setup
CREATE FUNCTION int_list_to_names(int[]) RETURNS text[]
  LANGUAGE sql AS $$ SELECT ARRAY['a'] $$;
CREATE CAST (int[] AS text[]) WITH FUNCTION int_list_to_names(int[]) AS IMPLICIT;

--# when one array goes through a user cast and another has a NULL element
--# then the elements are nullable
SELECT CASE WHEN false THEN ARRAY[1] ELSE ARRAY[NULL::text] END AS names
--> { names: (string | null)[] | null }
--~ names is never null: the user cast returns an array

--# when a built-in conversion applies although the array also has a user cast
--# then its NULL element keeps the elements nullable
SELECT COALESCE(ARRAY[NULL::int], ARRAY[1::bigint]) AS ids
--> { ids: (string | null)[] }
