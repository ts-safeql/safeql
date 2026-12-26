--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  last_name text
);

CREATE TABLE team (
  id integer PRIMARY KEY,
  lead_id integer
);

CREATE FUNCTION full_name(first text, last text)
RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT coalesce(first, '') || ' ' || coalesce(last, '') $$;

CREATE FUNCTION joined(a text, b text)
RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT a || $2 $$;

CREATE FUNCTION atomic_joined(a text, b text)
RETURNS text
LANGUAGE sql IMMUTABLE
RETURN a || b;

CREATE FUNCTION greet(p_name text, p_greeting text DEFAULT 'hello', p_suffix text DEFAULT NULL)
RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT p_greeting || p_name || coalesce(p_suffix, '') $$;

CREATE FUNCTION strict_greet(p_name text, p_suffix text DEFAULT NULL)
RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$ SELECT coalesce(p_name, '') || coalesce(p_suffix, '') $$;

CREATE FUNCTION tag_count(VARIADIC p_tags text[])
RETURNS integer
LANGUAGE sql IMMUTABLE AS $$ SELECT cardinality(p_tags) $$;

CREATE FUNCTION same(anyelement)
RETURNS anyelement
LANGUAGE sql IMMUTABLE AS $$ SELECT $1 $$;

CREATE FUNCTION described(p_id integer)
RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::text $$;

CREATE FUNCTION described(p_name text)
RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT coalesce(p_name, 'none') $$;

CREATE FUNCTION greeted(p_name text)
RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT greet(p_name) $$;

CREATE FUNCTION member_label(m member)
RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT coalesce($1.last_name, 'member') $$;

INSERT INTO member VALUES (1, 'Ada', NULL), (2, 'Alan', 'Turing');
INSERT INTO team VALUES (1, 1), (2, NULL);

--# when a SQL function's body handles NULL arguments itself
--# then a NULL argument still gives a string
SELECT full_name(first_name, last_name) AS name FROM member
--> { name: string }

--# then a row argument with a NULL field still gives a string
SELECT member_label(m) AS label FROM member m
--> { label: string }

--# when a SQL function's value is only as non-null as its arguments
--# then arguments read by name and as $2 each make it nullable
SELECT joined(first_name, 'x') AS both, joined(last_name, 'x') AS by_name, joined('x', last_name) AS by_number FROM member
--> { both: string; by_name: string | null; by_number: string | null }

--# then a RETURN body reads its arguments too
SELECT atomic_joined(first_name, 'x') AS first, atomic_joined(last_name, 'x') AS last FROM member
--> { first: string; last: string | null }

--# then an outer joined column makes it nullable
SELECT joined(m.first_name, 'x') AS name FROM team t LEFT JOIN member m ON m.id = t.lead_id
--> { name: string | null }

--# then a CASE that tests the argument narrows only the call in its branch
SELECT
  CASE WHEN last_name IS NOT NULL THEN joined(last_name, 'x') ELSE 'none' END AS tested,
  joined(last_name, 'x') AS untested
FROM member
--> { tested: string; untested: string | null }

--# then an argument that aggregates no rows makes it nullable
SELECT joined(max(first_name), 'x') AS last FROM member WHERE id < 0
--> { last: string | null }

--# when a call leaves out arguments that have defaults
--# then the value takes the nullability of each default
SELECT greet('Ada') AS filled, greet('Ada', NULL) AS replaced
--> { filled: string; replaced: string | null }

--# then named and mixed arguments fill the right parameters
SELECT greet(p_greeting => NULL, p_name => 'Ada') AS greeting, greet('Ada', p_suffix => NULL) AS suffix
--> { greeting: string | null; suffix: string }

--# when a STRICT function's body never returns NULL
--# then a NULL argument still makes the value nullable
SELECT strict_greet(first_name, '!') AS first, strict_greet(last_name, '!') AS last FROM member
--> { first: string; last: string | null }

--# then a NULL default makes the value nullable in SELECT and in FROM
SELECT strict_greet('Ada') AS direct, g AS listed FROM strict_greet('Ada') AS g
--> { direct: string | null; listed: string | null }

--# when a VARIADIC function is called
--# then listed arguments always give an array, and VARIADIC NULL gives NULL
SELECT tag_count('a', NULL) AS listed, tag_count(VARIADIC NULL) AS passed
--> { listed: number; passed: number | null }

--# when a polymorphic function returns its argument
--# then the value takes the nullability of the argument
SELECT same(first_name) AS first, same(last_name) AS last FROM member
--> { first: string; last: string | null }

--# when a SQL function has overloads
--# then each call reads the body it runs
SELECT described(1) AS by_id, described(NULL::text) AS by_name
--> { by_id: string | null; by_name: string }

--# when a SQL function passes its argument on
--# then the called function sees the nullability of the first call
SELECT greeted(first_name) AS first, greeted(last_name) AS last FROM member
--> { first: string; last: string | null }
