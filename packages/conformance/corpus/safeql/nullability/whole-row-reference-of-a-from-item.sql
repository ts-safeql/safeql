--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  last_name text,
  team_id integer
);

CREATE TYPE money_pair AS (amount numeric, currency text);

CREATE FUNCTION price_of(p_id integer)
RETURNS money_pair
LANGUAGE sql STABLE AS $$ SELECT NULL::numeric, NULL::text $$;

CREATE FUNCTION nickname_of(p_id integer)
RETURNS text
LANGUAGE sql STABLE AS $$ SELECT last_name FROM member WHERE id = p_id $$;

INSERT INTO team VALUES (1, 'Core');
INSERT INTO member VALUES (1, 'Ada', NULL, NULL), (2, 'Alan', 'Turing', 1);

--# when a FROM item is selected as a whole row
--# then a table's row is non-null, though its columns can be NULL
SELECT m FROM member m
--> { m: string }

--# then a subquery's or a VALUES list's row is non-null
SELECT s, v FROM (SELECT m.id, m.last_name FROM member m) AS s, (VALUES (1, NULL::text)) AS v (id, note)
--> { s: string; v: string }

--# then a composite function's row is non-null, though its fields are NULL
SELECT p FROM price_of(1) AS p
--> { p: string }

--# then GROUP BY the row keeps it non-null
SELECT t, count(*) AS n FROM team t GROUP BY t
--> { t: string; n: string }

--# then a row on the nullable side of a LEFT JOIN is nullable
SELECT m, t FROM member m LEFT JOIN team t ON t.id = m.team_id
--> { m: string; t: string | null }

--# then ROLLUP of the row makes it nullable
SELECT t, count(*) AS n FROM team t GROUP BY ROLLUP (t)
--> { t: string | null; n: string }

--# then a scalar function's value is nullable
SELECT n FROM nickname_of(1) AS n
--> { n: string | null }
