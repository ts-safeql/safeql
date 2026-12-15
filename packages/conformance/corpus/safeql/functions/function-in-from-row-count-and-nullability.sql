--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL
);

CREATE TYPE pair AS (left_part text, right_part text);

CREATE FUNCTION split_name(full_name text) RETURNS pair
  LANGUAGE sql IMMUTABLE AS $$ SELECT split_part(full_name, ' ', 1), split_part(full_name, ' ', 2) $$;

CREATE FUNCTION no_pair() RETURNS pair
  LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::pair $$;

CREATE FUNCTION shout(t text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT AS $$ SELECT upper(t) $$;

CREATE FUNCTION team_names() RETURNS SETOF text
  LANGUAGE sql STABLE AS $$ SELECT name FROM team $$;

--# when a scalar function is called in FROM
--# then upper() of a not-null column comes back as a non-null string
SELECT u.v, m.id FROM member m CROSS JOIN upper(m.first_name) AS u (v)
--> { v: string; id: number }

--# then lower() of a constant comes back as a non-null string
SELECT x FROM lower('ABC') AS x
--> { x: string }

--# when a function returning a composite is called in FROM
--# then the fields of split_name() are nullable
SELECT p.left_part, p.right_part FROM split_name('a b') AS p
--> { left_part: string | null; right_part: string | null }
--~ left_part is never null: split_part() of 'a b' gives 'a' and 'b'
--~ right_part is never null: split_part() of 'a b' gives 'a' and 'b'

--# then the fields of no_pair(), which returns NULL, are nullable
SELECT p.left_part, p.right_part FROM no_pair() AS p
--> { left_part: string | null; right_part: string | null }

--# when a set-returning function is called in FROM
--# then the left joined team_names() column is nullable
SELECT t.id, n.name FROM team t LEFT JOIN team_names() AS n (name) ON n.name = t.name
--> { id: number; name: string | null }
--~ name is never null: team_names() returns the name of every team

--# when a user function with one output column is called in FROM
--# then shout() of a not-null column is nullable in FROM and in SELECT
SELECT s, shout(m.first_name) AS direct FROM member m CROSS JOIN shout(m.first_name) AS s
--> { s: string | null; direct: string | null }
--~ s is never null: shout() returns NULL only for a NULL argument, and first_name is not null
--~ direct is never null: shout() returns NULL only for a NULL argument, and first_name is not null
