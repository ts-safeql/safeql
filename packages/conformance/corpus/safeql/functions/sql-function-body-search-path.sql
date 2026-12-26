--# setup
CREATE SCHEMA archive;

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  last_name text
);

CREATE TABLE archive.member (
  id integer,
  first_name text
);

CREATE SCHEMA "former,staff";

CREATE TABLE "former,staff".member (
  id integer,
  first_name text
);

CREATE TABLE archive.badge (
  id integer NOT NULL
);

CREATE FUNCTION archived_members()
RETURNS TABLE (id integer, first_name text)
LANGUAGE sql STABLE SET search_path = archive AS $$ SELECT id, first_name FROM member $$;

CREATE FUNCTION badge_ids()
RETURNS TABLE (id integer)
LANGUAGE sql STABLE SET search_path = archive, pg_temp AS $$ SELECT id FROM badge $$;

CREATE FUNCTION former_first_names()
RETURNS SETOF text
LANGUAGE sql STABLE SET search_path = "former,staff", public AS $$ SELECT first_name FROM member $$;

CREATE TABLE note (
  id integer PRIMARY KEY,
  body text
);

CREATE TABLE archive.note (
  id integer NOT NULL,
  body text NOT NULL
);

CREATE VIEW note_body AS SELECT body FROM note;

CREATE FUNCTION archived_note_bodies()
RETURNS TABLE (body text)
LANGUAGE sql STABLE SET search_path = archive AS $$ SELECT body FROM public.note_body $$;

CREATE FUNCTION atomic_note_bodies()
RETURNS TABLE (body text)
LANGUAGE sql STABLE
BEGIN ATOMIC
  SELECT body FROM note;
END;

CREATE FUNCTION archived_atomic_bodies()
RETURNS TABLE (body text)
LANGUAGE sql STABLE SET search_path = archive AS $$ SELECT body FROM public.atomic_note_bodies() $$;

CREATE FUNCTION note_bodies()
RETURNS TABLE (body text)
LANGUAGE sql STABLE AS $$ SELECT body FROM note $$;

CREATE FUNCTION atomic_called_note_bodies()
RETURNS TABLE (body text)
LANGUAGE sql STABLE
BEGIN ATOMIC
  SELECT body FROM note_bodies();
END;

CREATE FUNCTION archived_bodies_through_atomic()
RETURNS TABLE (body text)
LANGUAGE sql STABLE SET search_path = archive, public AS $$ SELECT body FROM public.atomic_called_note_bodies() $$;

CREATE FUNCTION atomic_archived_bodies()
RETURNS TABLE (body text)
LANGUAGE sql STABLE SET search_path = archive, public
BEGIN ATOMIC
  SELECT body FROM public.atomic_called_note_bodies();
END;

CREATE FUNCTION members_without_last_name()
RETURNS TABLE (last_name text)
LANGUAGE sql STABLE SET transform_null_equals = on AS $$
  SELECT last_name FROM member WHERE last_name = NULL
$$;

CREATE FUNCTION members_with_null_name()
RETURNS TABLE (last_name text)
LANGUAGE sql STABLE AS $$ SELECT last_name FROM member WHERE last_name = NULL $$;

CREATE FUNCTION atomic_members_without_last_name()
RETURNS TABLE (last_name text)
LANGUAGE sql STABLE SET transform_null_equals = on
BEGIN ATOMIC
  SELECT last_name FROM public.members_with_null_name();
END;

CREATE FUNCTION first_names()
RETURNS TABLE (first_name text)
LANGUAGE sql STABLE AS $$ SELECT first_name FROM member $$;

CREATE VIEW first_name_list AS SELECT first_name FROM public.first_names();

CREATE FUNCTION archived_listed_first_names()
RETURNS TABLE (first_name text)
LANGUAGE sql STABLE SET search_path = archive AS $$ SELECT first_name FROM public.first_name_list $$;

CREATE FUNCTION atomic_archived_first_names()
RETURNS TABLE (first_name text)
LANGUAGE sql STABLE SET search_path = archive
BEGIN ATOMIC
  SELECT first_name FROM public.first_names();
END;

CREATE FUNCTION title()
RETURNS text
LANGUAGE sql STABLE AS $$ SELECT 'current' $$;

CREATE FUNCTION archive.title()
RETURNS text
LANGUAGE sql STABLE AS $$ SELECT NULL::text $$;

CREATE FUNCTION session_title()
RETURNS text
LANGUAGE sql STABLE AS $$ SELECT title() $$;

CREATE FUNCTION archived_title()
RETURNS text
LANGUAGE sql STABLE SET search_path = archive AS $$ SELECT title() $$;

INSERT INTO member VALUES (1, 'Ada', NULL);
INSERT INTO archive.member VALUES (NULL, NULL);
INSERT INTO "former,staff".member VALUES (NULL, NULL);
INSERT INTO archive.badge VALUES (1);
INSERT INTO note VALUES (1, NULL);
INSERT INTO archive.note VALUES (1, 'kept');

--# when a SQL function sets its own search_path
--# then the body reads the table on the function's path
SELECT * FROM archived_members()
--> { id: number | null; first_name: string | null }

--# then a table only on the function's path keeps its not-null column
SELECT * FROM badge_ids()
--> { id: number }

--# then a quoted schema name on the path keeps its comma
SELECT f FROM former_first_names() f
--> { f: string | null }

--# then a view in the body reads the tables it was created on
SELECT * FROM archived_note_bodies()
--> { body: string | null }

--# then a BEGIN ATOMIC function it calls reads the tables it was created on
SELECT * FROM archived_atomic_bodies()
--> { body: string | null }

--# then a function called through a view uses the function's path
SELECT * FROM archived_listed_first_names()
--> { first_name: string | null }

--# then the same view read beside the function keeps the session's path
SELECT l.first_name AS listed, a.first_name AS archived FROM first_name_list l, archived_listed_first_names() a
--> { listed: string; archived: string | null }

--# then a function called through a BEGIN ATOMIC function uses the path
SELECT * FROM archived_bodies_through_atomic()
--> { body: string }

--# then a function that returns one value calls the function on its own path
SELECT session_title() AS session, archived_title() AS archived
--> { session: string; archived: string | null }

--# when a BEGIN ATOMIC function sets its own search_path
--# then a function it calls uses that path
SELECT * FROM atomic_archived_first_names()
--> { first_name: string | null }

--# then a function it calls through another BEGIN ATOMIC function uses it too
SELECT * FROM atomic_archived_bodies()
--> { body: string }

--# when the same functions are called without a search_path of their own
--# then the called function reads the table on the session's path
SELECT * FROM atomic_called_note_bodies()
--> { body: string | null }

--# when a SQL function sets another setting
--# then the columns are nullable, since the setting can change the body
SELECT * FROM members_without_last_name()
--> { last_name: string | null }

--# then a BEGIN ATOMIC function is nullable too, as the functions it calls see it
SELECT * FROM atomic_members_without_last_name()
--> { last_name: string | null }
