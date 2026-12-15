--# setup
CREATE TABLE request (
  id integer NOT NULL,
  tag text NOT NULL
);
CREATE TABLE request_child () INHERITS (request);
CREATE TABLE request_grandchild () INHERITS (request_child);
DO $$
BEGIN
  ALTER TABLE request_grandchild ALTER COLUMN tag DROP NOT NULL;
EXCEPTION WHEN invalid_table_definition THEN
  EXECUTE 'ALTER TABLE request ALTER CONSTRAINT request_tag_not_null NO INHERIT';
  EXECUTE 'ALTER TABLE request_child ALTER CONSTRAINT request_tag_not_null NO INHERIT';
  ALTER TABLE request_grandchild ALTER COLUMN tag DROP NOT NULL;
END
$$;

CREATE TABLE note (
  id integer NOT NULL,
  body text NOT NULL,
  body_length integer GENERATED ALWAYS AS (length(body)) STORED
);
CREATE TABLE note_left () INHERITS (note);
CREATE TABLE note_right () INHERITS (note);
CREATE TABLE note_leaf (
  body_length integer GENERATED ALWAYS AS (NULL::integer) STORED
) INHERITS (note_left, note_right);

--# when a grandchild drops an inherited NOT NULL
--# then the column is nullable when read from the top table
SELECT id, tag FROM request
--> { id: number; tag: string | null }

--# then the column is non-null when read from ONLY the top table
SELECT id, tag FROM ONLY request
--> { id: number; tag: string }

--# when a table under two parents overrides a generated column with NULL
--# then the generated column is nullable when read from the top table
SELECT id, body_length FROM note
--> { id: number; body_length: number | null }

--# then the generated column is nullable when read from either parent
SELECT l.body_length AS left_length, r.body_length AS right_length
FROM note_left l
CROSS JOIN note_right r
--> { left_length: number | null; right_length: number | null }

--# then the generated column is non-null when read from ONLY the top table
SELECT id, body_length FROM ONLY note
--> { id: number; body_length: number }
