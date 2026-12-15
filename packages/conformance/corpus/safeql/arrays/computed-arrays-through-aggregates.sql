--# when max() picks one of the arrays a CASE returns
--# then the elements are nullable when an arm has a NULL element
SELECT
  max(CASE WHEN id > 0 THEN ARRAY[NULL::int] ELSE ARRAY[1] END) AS largest,
  max(CASE WHEN id > 0 THEN ARRAY[2] ELSE ARRAY[1] END) AS proved
FROM (VALUES (1)) AS v (id)
--> { largest: (number | null)[]; proved: number[] }
