--# setup
CREATE FUNCTION int_list_to_names(int[]) RETURNS text[]
  LANGUAGE sql AS $$ SELECT ARRAY['a'] $$;
CREATE CAST (int[] AS text[]) WITH FUNCTION int_list_to_names(int[]) AS IMPLICIT;

--# when one array goes through a user cast and another has a NULL element
--# then the elements are nullable
SELECT CASE WHEN false THEN ARRAY[1] ELSE ARRAY[NULL::text] END AS names
--> { names: (string | null)[] }
