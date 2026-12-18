--# setup
CREATE FUNCTION int_list_to_names(int[]) RETURNS text[]
  LANGUAGE sql STRICT AS $$ SELECT ARRAY['a'] $$;
CREATE CAST (int[] AS text[]) WITH FUNCTION int_list_to_names(int[]);

CREATE TABLE item (id int NOT NULL);

--# when a user cast turns an array into another array type
--# then the elements are its own, not those of the array it casts
SELECT (CASE WHEN true THEN ARRAY[NULL::int] ELSE ARRAY[1] END)::text[] AS names
--> { names: string[] | null }
--~ names is never null: the user cast returns an array

--# then it is not a two-dimensional array like the one it casts
SELECT
  (CASE WHEN i.id > 1 THEN ARRAY[[1], [2]] END)::text[] AS names,
  (CASE WHEN i.id > 1 THEN ARRAY[[1], [2]] END)::_text AS named
FROM item i
--> { names: string[] | null; named: string[] | null }

--# when the array is written inside the cast
--# then each item is cast on its own, so a NULL element stays
SELECT COALESCE(ARRAY[1, NULL]::text[], '{}') AS names
--> { names: (string | null)[] }
