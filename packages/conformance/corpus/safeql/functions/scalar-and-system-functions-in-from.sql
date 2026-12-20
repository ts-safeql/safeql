--# setup

CREATE TABLE item (
  id integer PRIMARY KEY,
  name text NOT NULL,
  label text
);

CREATE FUNCTION label_of(p_id integer) RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT label FROM item WHERE id = p_id $$;

INSERT INTO item VALUES (1, 'Lamp', NULL);

--# when a string function returns rows in FROM
--# then regexp_matches() gives a nullable text array per match
SELECT m FROM item e, regexp_matches(e.name, '([a-z]+)', 'g') AS m
--> { m: (string | null)[] | null }
--~ m is never null: regexp_matches() returns one array per match

--# then regexp_split_to_table() gives non-null text parts
SELECT part FROM item e, regexp_split_to_table(e.name, '\s+') AS part
--> { part: string }

--# then string_to_table() with a null_string argument gives nullable parts
SELECT piece FROM string_to_table('a,,b', ',', '') AS piece
--> { piece: string | null }

--# when a scalar function in FROM has no alias
--# then the lower() column is named lower
SELECT * FROM lower('ABC')
--> { lower: string }

--# when an SQL value function is called in FROM
--# then the column is that function's non-null value
SELECT d, t, u FROM current_date AS d, localtimestamp AS t, current_user AS u
--> { d: Date; t: Date; u: string }

--# when a scalar user function in FROM has WITH ORDINALITY
--# then the value is nullable, and the ordinal counts its one row
SELECT l.label, l.n FROM item e, label_of(e.id) WITH ORDINALITY AS l (label, n)
--> { label: string | null; n: string }

--# when a system function is called in FROM
--# then the ts_stat() word column is nullable
SELECT t.word FROM ts_stat('SELECT to_tsvector(''simple'', ''a b'')') AS t
--> { word: string | null }
--~ word is never null: ts_stat() returns a row per word

--# then the pg_get_keywords() columns are nullable
SELECT word, catcode FROM pg_get_keywords()
--> { word: string | null; catcode: string | null }
--~ word is never null: every keyword has a word and a category
--~ catcode is never null: every keyword has a word and a category

--# when a function call in FROM is invalid
--# then the query fails because the function does not exist
SELECT x FROM no_such_function(1) AS x
--> !! postgres-error: function no_such_function(integer) does not exist

--# then the query fails on a column definition list after generate_series()
SELECT r.n FROM generate_series(1, 3) AS r (n integer)
--> !! postgres-error: a column definition list is only allowed for functions returning "record"
