--# setup
CREATE FUNCTION int_list_to_names(int[]) RETURNS text[]
  LANGUAGE sql AS $$ SELECT ARRAY['a'] $$;
CREATE CAST (int[] AS text[]) WITH FUNCTION int_list_to_names(int[]);

--# when a user cast turns an array into another array type
--# then the elements are its own, not those of the array it casts
SELECT (CASE WHEN true THEN ARRAY[NULL::int] ELSE ARRAY[1] END)::text[] AS names
--> { names: string[] | null }
--~ names is never null: the user cast returns an array
