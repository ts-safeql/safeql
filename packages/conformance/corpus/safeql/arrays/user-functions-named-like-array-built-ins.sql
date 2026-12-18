--# setup
CREATE TABLE item (
  id int PRIMARY KEY,
  title text NOT NULL
);

INSERT INTO item VALUES (1, 'lamp'), (2, 'desk');

CREATE FUNCTION array_agg(integer) RETURNS integer[]
  LANGUAGE sql AS $$ SELECT ARRAY[NULL::integer] $$;
CREATE FUNCTION array_agg(integer[]) RETURNS integer[]
  LANGUAGE sql AS $$ SELECT ARRAY[NULL::integer] $$;
CREATE FUNCTION array_agg(text) RETURNS text[]
  LANGUAGE sql AS $$ SELECT CASE WHEN $1 = 'lamp' THEN NULL ELSE ARRAY[$1] END $$;
CREATE FUNCTION array_cat(integer[], integer[]) RETURNS integer[]
  LANGUAGE sql AS $$ SELECT ARRAY[NULL::integer] $$;
CREATE FUNCTION regexp_match(integer) RETURNS text[]
  LANGUAGE sql AS $$ SELECT ARRAY['a'] $$;

--# when a user function matches the arguments exactly
--# then array_agg() calls it, so the elements and dimensions are its own
SELECT array_agg(1) AS list, array_agg(ARRAY[1]) AS flat
--> { list: number[] | null; flat: number[] | null }
--~ list is never null: the user function returns an array
--~ flat is never null: the user function returns an array

--# then array_cat() of 2D arrays calls it and keeps the one dimension it returns
SELECT array_cat(ARRAY[[1]], ARRAY[[2]]) AS list
--> { list: number[] | null }
--~ list is never null: the user function returns an array

--# then array_agg() over a group calls it and can return NULL
SELECT array_agg(title) AS titles FROM item GROUP BY title
--> { titles: string[] | null }

--# then regexp_match() calls it, so the elements are its own
SELECT regexp_match(1) AS matched
--> { matched: string[] | null }
--~ matched is never null: the user function returns an array

--# when no user function matches the arguments exactly
--# then the built-ins are called and keep their array rules
SELECT array_agg(ARRAY['a'::text]) AS grid, array_cat(ARRAY['a'::text], ARRAY[NULL::text]) AS list
--> { grid: string[][] | null; list: (string | null)[] }
--~ grid is never null: an aggregate without FROM runs over one row
