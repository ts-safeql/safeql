--# when an SQL array holds built JSON
--# then each ARRAY[] adds one level
SELECT
  ARRAY[jsonb_build_object('x', 1)] AS flat,
  ARRAY[ARRAY[jsonb_build_object('x', 1)]] AS nested,
  ARRAY[ARRAY[jsonb_build_array(1)]] AS lists
--> { flat: { x: number }[]; nested: { x: number }[][]; lists: number[][][] }
