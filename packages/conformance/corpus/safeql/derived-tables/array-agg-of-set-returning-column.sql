--# setup

CREATE TABLE member (
  id integer PRIMARY KEY,
  tags text[] NOT NULL
);

--# when array_agg() reads a derived column made by unnest() in the select list
--# then array_agg() of an unnested literal array is a nullable string array
SELECT array_agg(k) AS a FROM (SELECT unnest(ARRAY['x', 'y']) AS k) s
--> { a: string[] | null }
--~ a is never null: unnest() always gives the two literal elements

--# then array_agg() of an unnested column is a nullable string array
SELECT array_agg(k) AS b FROM (SELECT unnest(tags) AS k FROM member) s
--> { b: string[] | null }

--# then COALESCE with '{}' makes the unnested parameter array non-null
SELECT coalesce(array_agg(k), '{}') AS c FROM (SELECT unnest($1::text[]) AS k) s
--> { c: string[] }
