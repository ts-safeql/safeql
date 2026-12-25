--# setup
CREATE TABLE member (
  first_name text NOT NULL,
  last_name text
);
CREATE TABLE team (
  name text NOT NULL,
  loud_name text GENERATED ALWAYS AS (pg_catalog.upper(name)) STORED
);
CREATE VIEW loud_member AS SELECT pg_catalog.upper(first_name) AS loud_name FROM member;
CREATE FUNCTION loud_members() RETURNS TABLE (loud_name text) LANGUAGE sql STABLE
BEGIN ATOMIC
  SELECT pg_catalog.upper(first_name) FROM member;
END;
CREATE FUNCTION loud_suffixes(suffix text DEFAULT pg_catalog.upper('x'))
RETURNS TABLE (loud_suffix text) LANGUAGE sql STABLE AS $$ SELECT suffix $$;
CREATE SCHEMA shadow;
CREATE FUNCTION shadow.upper(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::text $$;
CREATE FUNCTION shadow.length(t text) RETURNS integer LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::integer $$;
CREATE FUNCTION shadow.date(at timestamptz) RETURNS date LANGUAGE sql STABLE AS $$ SELECT NULL::date $$;
CREATE FUNCTION shadow.text_eq(a text, b text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::boolean $$;
CREATE OPERATOR shadow.= (LEFTARG = text, RIGHTARG = text, FUNCTION = shadow.text_eq);
CREATE FUNCTION shadow.text_cat(a text, b text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::text $$;
CREATE OPERATOR shadow.|| (LEFTARG = text, RIGHTARG = text, FUNCTION = shadow.text_cat);
SET search_path = shadow, pg_catalog, public;

--# when a schema ahead of pg_catalog shadows upper() and length()
--# then upper() resolves to the shadow function and is nullable
SELECT upper(first_name) AS u FROM member
--> { u: string | null }

--# then length() resolves to the shadow function and is nullable
SELECT length(first_name) AS n FROM member
--> { n: number | null }

--# then date() of a timestamptz resolves to the shadow function and is nullable
SELECT date(now()) AS today
--> { today: Date | null }

--# then pg_catalog.upper() is the built-in and non-null
SELECT pg_catalog.upper(first_name) AS u FROM member
--> { u: string }

--# then an unshadowed lower() is the built-in and non-null
SELECT lower(first_name) AS l FROM member
--> { l: string }

--# then a view that calls pg_catalog.upper() returns a non-null column
SELECT loud_name FROM loud_member
--> { loud_name: string }

--# then a generated column that calls pg_catalog.upper() is non-null
SELECT loud_name FROM team
--> { loud_name: string }

--# then a BEGIN ATOMIC function that calls pg_catalog.upper() is non-null
SELECT loud_name FROM loud_members()
--> { loud_name: string }

--# then an argument default that calls pg_catalog.upper() is non-null
SELECT loud_suffix FROM loud_suffixes()
--> { loud_suffix: string }

--# when a schema ahead of pg_catalog shadows the || operator
--# then || resolves to the shadow operator and is nullable
SELECT first_name || 'x' AS c FROM member
--> { c: string | null }

--# then OPERATOR(pg_catalog.||) is the built-in and non-null
SELECT first_name OPERATOR(pg_catalog.||) 'x' AS c FROM member
--> { c: string }

--# when a schema ahead of pg_catalog shadows = for text
--# then last_name filtered with the shadow = in WHERE is nullable
SELECT last_name FROM member WHERE last_name = 'smith'
--> { last_name: string | null }
--~ last_name is never null: the shadow = returns NULL, so WHERE keeps no row

--# then the joined name compared with the shadow = in WHERE is nullable
SELECT m.first_name, t.name
FROM member m
LEFT JOIN team t ON t.name = m.first_name
WHERE t.name = 'core'
--> { first_name: string; name: string | null }
--~ name is never null: the shadow = returns NULL, so WHERE keeps no row

--# then first_name compared with the shadow = in the select list is nullable
SELECT first_name = 'ann' AS is_ann FROM member
--> { is_ann: boolean | null }
