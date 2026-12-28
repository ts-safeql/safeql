--# setup
CREATE DOMAIN rank_value AS integer;

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  last_name text,
  rank rank_value
);

CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  lead_id integer
);

CREATE FUNCTION text_plus_int(a text, b integer) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN b > 0 THEN a END $$;
CREATE OPERATOR + (LEFTARG = text, RIGHTARG = integer, FUNCTION = text_plus_int);

CREATE FUNCTION loose_text_eq(a text, b text) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$ SELECT lower(a) = lower(b) $$;
CREATE OPERATOR === (LEFTARG = text, RIGHTARG = text, FUNCTION = loose_text_eq);

CREATE FUNCTION int_concat(a integer, b integer) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$ SELECT a::text || b::text $$;
CREATE OPERATOR || (LEFTARG = integer, RIGHTARG = integer, FUNCTION = int_concat);

CREATE FUNCTION never_equal(a rank_value, b rank_value) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::boolean $$;
CREATE OPERATOR = (LEFTARG = rank_value, RIGHTARG = rank_value, FUNCTION = never_equal);

INSERT INTO team VALUES (-1, 'no member has this name', NULL);

--# when a user-defined operator is applied
--# then the text + integer operator is nullable
SELECT first_name + id AS s FROM member
--> { s: string | null }

--# then the + result from a left joined WITH query is nullable
WITH tagged AS (SELECT id, first_name + 1 AS tagged FROM member)
SELECT t.name, x.tagged
FROM team t
LEFT JOIN tagged x ON x.id = t.lead_id
--> { name: string; tagged: string | null }

--# then === is nullable for two columns and for a column with itself
SELECT first_name === last_name AS same, first_name === first_name AS self FROM member
--> { same: boolean | null; self: boolean | null }
--~ self is never null: first_name is not null, and loose_text_eq() compares lower() of it with itself

--# then last_name is nullable after a WHERE on ===
SELECT last_name FROM member WHERE last_name === 'smith'
--> { last_name: string | null }
--~ last_name is never null: === is NULL for a NULL last_name, so WHERE drops that row

--# then the user || on integers is nullable
SELECT id || id AS doubled FROM member
--> { doubled: string | null }
--~ doubled is never null: id is not null, and int_concat() concatenates its text

--# then a LEFT JOIN ON === makes the joined first_name nullable
SELECT t.name, m.first_name
FROM team t
LEFT JOIN member m ON m.last_name === t.name
--> { name: string; first_name: string | null }

--# when a user = operator is defined for a domain
--# then the left joined rank is nullable after WHERE rank = rank
SELECT t.name, m.rank
FROM team t
LEFT JOIN member m ON m.id = t.lead_id
WHERE m.rank = m.rank
--> { name: string; rank: number | null }
--~ rank is never null: never_equal() returns NULL, so WHERE keeps no row

--# then rank = rank is nullable
SELECT rank = rank AS same FROM member WHERE rank IS NOT NULL
--> { same: boolean | null }

--# then IS DISTINCT FROM over the user = is nullable
SELECT rank IS DISTINCT FROM rank AS differs FROM member WHERE rank IS NOT NULL
--> { differs: boolean | null }

--# then IS NOT DISTINCT FROM over the user = is nullable
SELECT rank IS NOT DISTINCT FROM rank AS same FROM member WHERE rank IS NOT NULL
--> { same: boolean | null }

--# then NULLIF over the user = is nullable
SELECT nullif(rank, rank) AS r FROM member WHERE rank IS NOT NULL
--> { r: number | null }
--~ r is never null: never_equal() returns NULL, so NULLIF keeps the not-null rank

--# then IN over the user = is nullable
SELECT rank IN (rank) AS present FROM member WHERE rank IS NOT NULL
--> { present: boolean | null }

--# when IS DISTINCT FROM compares with built-in equality
--# then IS DISTINCT FROM gives a non-null boolean
SELECT id IS DISTINCT FROM 1 AS differs, last_name IS NOT DISTINCT FROM NULL AS missing FROM member
--> { differs: boolean; missing: boolean }

--# when row-wise IS NOT DISTINCT FROM compares fields with built-in equality
--# then it gives a non-null boolean
SELECT (id, last_name) IS NOT DISTINCT FROM (1, NULL) AS same FROM member
--> { same: boolean }
