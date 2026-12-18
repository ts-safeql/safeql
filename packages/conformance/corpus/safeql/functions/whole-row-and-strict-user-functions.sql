--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  last_name text
);

CREATE TABLE team (
  name text NOT NULL,
  lead_id integer REFERENCES member (id)
);

CREATE FUNCTION full_name(m member) RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT m.first_name || ' ' || m.last_name $$;

CREATE FUNCTION shout(t text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT AS $$ SELECT upper(t) $$;

--# when a function takes a whole table row
--# then full_name(m) is nullable
SELECT full_name(m) AS name FROM member m
--> { name: string | null }

--# then m.full_name calls the function and is nullable
SELECT m.full_name AS name FROM member m
--> { name: string | null }

--# then first_name(m) reads the first_name column as a non-null string
SELECT first_name(m) AS fn FROM member m
--> { fn: string }

--# when a STRICT user function takes a column
--# then shout() of first_name and of last_name are both nullable
SELECT shout(first_name) AS a, shout(last_name) AS b FROM member
--> { a: string | null; b: string | null }
--~ a is never null: shout() returns NULL only for a NULL argument, and first_name is not null

--# then shout() of a left joined column is nullable
SELECT t.name, shout(m.first_name) AS lead FROM team t LEFT JOIN member m ON m.id = t.lead_id
--> { name: string; lead: string | null }

--# when a user function is called inside a UNION in a WITH query
--# then the union column is nullable
WITH names AS (
  SELECT shout(first_name) AS n FROM member
  UNION
  SELECT name FROM team
)
SELECT n FROM names
--> { n: string | null }
--~ n is never null: first_name and team.name are not null, and shout() keeps a value
