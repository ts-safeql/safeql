--# setup

CREATE TABLE item (
  id integer PRIMARY KEY,
  plate text NOT NULL,
  owner_name text
);
CREATE TABLE item_child (
  axles integer NOT NULL
) INHERITS (item);

CREATE TABLE request (
  id integer NOT NULL,
  tag text NOT NULL
);
CREATE TABLE request_child (
  lessor text NOT NULL
) INHERITS (request);
DO $$
BEGIN
  ALTER TABLE request_child ALTER COLUMN tag DROP NOT NULL;
EXCEPTION WHEN invalid_table_definition THEN
  EXECUTE 'ALTER TABLE request ALTER CONSTRAINT request_tag_not_null NO INHERIT';
  ALTER TABLE request_child ALTER COLUMN tag DROP NOT NULL;
END
$$;

CREATE TABLE note (
  id integer NOT NULL,
  body text NOT NULL,
  body_length integer GENERATED ALWAYS AS (length(body)) STORED
);
CREATE TABLE note_child (
  body_length integer GENERATED ALWAYS AS (NULL::integer) STORED
) INHERITS (note);

--# when a table has an inheriting child
--# then SELECT * lists the parent columns with only owner_name nullable
SELECT * FROM item
--> { id: number; plate: string; owner_name: string | null }

--# then SELECT FROM ONLY the parent follows the same constraints
SELECT id, plate FROM ONLY item
--> { id: number; plate: string }

--# then the inherited and child NOT NULL columns are non-null
SELECT id, plate, axles FROM item_child
--> { id: number; plate: string; axles: number }

--# when a child drops an inherited NOT NULL
--# then the parent tag column is nullable
SELECT id, tag FROM request
--> { id: number; tag: string | null }

--# then the child tag column is nullable
SELECT id, tag, lessor FROM request_child
--> { id: number; tag: string | null; lessor: string }

--# when a child overrides a generated column with a nullable expression
--# then the parent's generated column is nullable
SELECT id, body_length FROM note
--> { id: number; body_length: number | null }

--# then SELECT FROM ONLY the parent has the generated column non-null
SELECT id, body_length FROM ONLY note
--> { id: number; body_length: number }
