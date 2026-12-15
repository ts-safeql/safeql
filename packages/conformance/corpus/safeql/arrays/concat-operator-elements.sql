--# setup
CREATE TABLE item (
  id int PRIMARY KEY,
  stock int,
  related int[]
);

INSERT INTO item VALUES (1, NULL, NULL), (2, 5, '{1}');

CREATE FUNCTION first_list(a text[], b text[]) RETURNS text[]
  LANGUAGE sql AS $$ SELECT ARRAY['a'] $$;
CREATE OPERATOR || (LEFTARG = text[], RIGHTARG = text[], FUNCTION = first_list);

--# when || adds a NULL to an array
--# then a typed NULL is kept as an element and an untyped NULL adds nothing
SELECT
  ARRAY[1] || NULL::int AS appended,
  NULL::int || ARRAY[1] AS prepended,
  ARRAY[1] || ARRAY[NULL::int] AS joined,
  ARRAY[NULL::int] || ARRAY[1] AS joined_first,
  ARRAY[1] || '{NULL}' AS literal,
  ARRAY[1] || NULL AS kept
--> { appended: (number | null)[]; prepended: (number | null)[]; joined: (number | null)[]; joined_first: (number | null)[]; literal: (number | null)[]; kept: number[] }

--# when || joins nullable columns
--# then only two arrays can join to NULL
SELECT id, related || stock AS appended, stock || related AS prepended, related || related AS doubled, related || NULL AS kept
FROM item
--> { id: number; appended: (number | null)[]; prepended: (number | null)[]; doubled: number[] | null; kept: number[] | null }

--# when || joins arrays of more than one dimension
--# then the result has the most dimensions of the two
SELECT ARRAY[[1]] || ARRAY[[2]] AS grid, ARRAY[1] || ARRAY[[NULL::int]] AS grown, ARRAY[1] || ARRAY[2] AS list
--> { grid: number[][]; grown: (number | null)[][]; list: number[] }

--# when a user || matches the arrays exactly
--# then it is called and keeps the one dimension it returns
SELECT ARRAY[['a']] || ARRAY[['b']] AS mine, ARRAY[[1]] || ARRAY[[2]] AS builtin
--> { mine: string[] | null; builtin: number[][] }
--~ mine is never null: the user function returns an array
