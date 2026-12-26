--# min_version 180000

--# setup
CREATE SCHEMA archive;

CREATE TABLE note (
  id integer PRIMARY KEY,
  body text NOT NULL
);

CREATE TABLE archive.note (
  id integer,
  body text
);

CREATE FUNCTION set_path_note_bodies()
RETURNS SETOF text
LANGUAGE sql AS $$ SET LOCAL search_path = archive; SELECT body FROM note $$;

CREATE FUNCTION configured_note_bodies()
RETURNS SETOF text
LANGUAGE sql AS $$ SELECT set_config('search_path', 'archive', true); SELECT body FROM note $$;

CREATE FUNCTION use_archive()
RETURNS void
LANGUAGE plpgsql AS $$ BEGIN PERFORM set_config('search_path', 'archive', true); END $$;

CREATE FUNCTION archived_note_bodies()
RETURNS SETOF text
LANGUAGE sql AS $$ SELECT use_archive(); SELECT body FROM note $$;

CREATE FUNCTION title()
RETURNS text
LANGUAGE sql AS $$ SELECT 'kept' $$;

CREATE FUNCTION archive.title()
RETURNS text
LANGUAGE sql AS $$ SELECT NULL $$;

CREATE FUNCTION read_title(path text)
RETURNS text
LANGUAGE sql AS $$ SELECT 1; SELECT title() $$;

CREATE FUNCTION archived_title()
RETURNS text
LANGUAGE sql AS $$ SELECT read_title(set_config('search_path', 'archive', true)) $$;

INSERT INTO note VALUES (1, 'kept');
INSERT INTO archive.note VALUES (1, NULL);

--# when a SQL function's body changes the search_path before its last statement
--# then SET makes the columns nullable
SELECT body FROM set_path_note_bodies() AS body
--> { body: string | null }

--# then set_config() makes the columns nullable
SELECT body FROM configured_note_bodies() AS body
--> { body: string | null }

--# then a call to a function that sets it makes the columns nullable
SELECT body FROM archived_note_bodies() AS body
--> { body: string | null }

--# then set_config() in the last statement counts for the functions it calls
SELECT archived_title() AS title
--> { title: string | null }
