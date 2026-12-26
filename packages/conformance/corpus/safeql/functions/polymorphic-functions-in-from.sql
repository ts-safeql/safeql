--# setup
CREATE TYPE pair AS (name text, label text);

CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  holder pair NOT NULL
);

CREATE FUNCTION same(anyelement) RETURNS anyelement
  LANGUAGE sql IMMUTABLE AS $$ SELECT $1 $$;

INSERT INTO team VALUES (1, 'core', ROW(NULL, NULL)), (2, 'ops', ROW('Ann', 'lead'));

--# when a function returning anyelement is called in FROM with a scalar
--# then same() of a not-null column is non-null
SELECT t.id, x FROM team t, same(t.name) AS x
--> { id: number; x: string }

--# when a function returning anyelement is called in FROM with a composite
--# then the fields are nullable
SELECT x.* FROM team t, same(t.holder) AS x
--> { name: string | null; label: string | null }

--# then the second field in ROWS FROM is nullable, not the upper() after it
SELECT x.a, x.b FROM team t, ROWS FROM (same(t.holder), upper('a')) AS x (a, b)
--> { a: string | null; b: string | null }
