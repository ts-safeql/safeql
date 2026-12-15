--# setup

CREATE TABLE member (
  id integer PRIMARY KEY
);

CREATE TYPE pair AS (name text, label text);

CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  note text,
  holder pair NOT NULL
);

CREATE FUNCTION totals(OUT sum integer, OUT n integer)
  LANGUAGE sql IMMUTABLE AS $$ SELECT 10, 2 $$;

CREATE FUNCTION maybe_totals(OUT sum integer, OUT n integer) RETURNS SETOF record
  LANGUAGE sql IMMUTABLE AS $$ VALUES (NULL::integer, 1) $$;

INSERT INTO team VALUES (1, 'core', NULL, ROW('Ann', 'lead')), (2, 'ops', 'on call', ROW(NULL, NULL));

--# when a one-argument call names a field of a composite column
--# then label(holder) and name(holder) are nullable field reads
SELECT label(b.holder) AS label, name(b.holder) AS name FROM team b
--> { label: string | null; name: string | null }

--# then a field read from a left joined row is nullable
SELECT m.id, label(b.holder) AS label FROM member m LEFT JOIN team b ON b.id = m.id
--> { id: number; label: string | null }

--# when a one-argument call names a column of a table row
--# then note(t) is nullable like the note column
select note(t) as n from team t
--> { n: string | null }

--# then name(t) is non-null like the name column
select name(t) as n from team t
--> { n: string }

--# when a one-argument call names an OUT parameter of a function in FROM
--# then sum(r) and n(r) read the OUT columns as nullable numbers
SELECT sum(r) AS total, n(r) AS n FROM totals() AS r
--> { total: number | null; n: number | null }
--~ total is never null: totals() returns 10 and 2
--~ n is never null: totals() returns 10 and 2

--# then sum(r) over a set-returning function is a nullable field read
SELECT sum(r) AS total FROM maybe_totals() AS r
--> { total: number | null }
