--# when CASE picks one of its arrays
--# then the elements are nullable when an arm has a NULL element
SELECT
  CASE WHEN true THEN ARRAY[NULL::int] ELSE ARRAY[1] END AS picked,
  CASE WHEN true THEN ARRAY[1] ELSE ARRAY[2] END AS proved
--> { picked: (number | null)[]; proved: number[] }

--# when NULLIF returns its first array
--# then the elements are those of the first array
SELECT NULLIF(ARRAY[NULL::int], ARRAY[1]) AS kept, NULLIF(ARRAY[1], ARRAY[2]) AS proved
--> { kept: (number | null)[] | null; proved: number[] | null }
--~ kept is never null: the arrays differ
--~ proved is never null: the arrays differ

--# when an array with a NULL element is sliced
--# then the slice has nullable elements
SELECT (ARRAY[NULL::int, 1])[1:1] AS head
--> { head: (number | null)[] | null }
--~ head is never null: a slice of a not-null array is an array, empty past its end

--# when GREATEST or LEAST picks one of its arrays
--# then the elements are nullable when an array has a NULL element
SELECT GREATEST(ARRAY[NULL::int], ARRAY[1]) AS largest, LEAST(ARRAY[1], ARRAY[2]) AS smallest
--> { largest: (number | null)[]; smallest: number[] }

--# then nested arrays keep both dimensions
SELECT GREATEST(ARRAY[[1, 2]], ARRAY[[3, 4]]) AS largest
--> { largest: number[][] }

--# when an array with a NULL element is given a collation
--# then the elements stay nullable
SELECT ARRAY[NULL::text] COLLATE "C" AS names
--> { names: (string | null)[] }

--# when an array with a NULL element is cast to another array type
--# then the elements stay nullable
SELECT
  (CASE WHEN true THEN ARRAY[NULL::int] ELSE ARRAY[1] END)::text[] AS chosen,
  GREATEST(ARRAY[NULL::int], ARRAY[1])::text[] AS largest,
  (ARRAY[NULL::text] COLLATE "C")::varchar[] AS collated
--> { chosen: (string | null)[]; largest: (string | null)[]; collated: (string | null)[] }
