--# setup
DO $$
BEGIN
  CREATE ROLE note_owner;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END
$$;

CREATE SCHEMA note_owner AUTHORIZATION note_owner;

CREATE TABLE note (
  id integer PRIMARY KEY,
  body text NOT NULL
);

CREATE TABLE note_owner.note (
  id integer,
  body text
);

ALTER TABLE note_owner.note OWNER TO note_owner;

CREATE FUNCTION note_owner.owned_note_bodies()
RETURNS TABLE (body text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = "$user", public AS $$ SELECT body FROM note $$;

ALTER FUNCTION note_owner.owned_note_bodies() OWNER TO note_owner;

CREATE FUNCTION caller_note_bodies()
RETURNS TABLE (body text)
LANGUAGE sql STABLE SET search_path = "$user", public AS $$ SELECT body FROM note $$;

CREATE FUNCTION wrapped_note_bodies()
RETURNS TABLE (body text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT body FROM caller_note_bodies() $$;

ALTER FUNCTION wrapped_note_bodies() OWNER TO note_owner;

CREATE FUNCTION inherited_note_bodies()
RETURNS TABLE (body text)
LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT body FROM note $$;

ALTER FUNCTION inherited_note_bodies() OWNER TO note_owner;

CREATE VIEW caller_note_list AS SELECT body FROM public.caller_note_bodies();

GRANT SELECT ON caller_note_list TO note_owner;

CREATE FUNCTION listed_note_bodies()
RETURNS TABLE (body text)
LANGUAGE sql STABLE SET search_path = public AS $$ SELECT body FROM caller_note_list $$;

CREATE FUNCTION owned_listed_note_bodies()
RETURNS TABLE (body text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT body FROM caller_note_list $$;

ALTER FUNCTION owned_listed_note_bodies() OWNER TO note_owner;

CREATE SCHEMA vault;

CREATE TABLE vault.note (
  id integer PRIMARY KEY,
  body text NOT NULL
);

CREATE FUNCTION vault_note_bodies()
RETURNS TABLE (body text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = vault, note_owner AS $$ SELECT body FROM note $$;

ALTER FUNCTION vault_note_bodies() OWNER TO note_owner;

INSERT INTO note VALUES (1, 'kept');
INSERT INTO note_owner.note VALUES (1, NULL);

--# when a SQL function's search_path starts with "$user"
--# then a SECURITY DEFINER function reads its owner's nullable table
SELECT body FROM note_owner.owned_note_bodies()
--> { body: string | null }

--# then a function run as the caller reads the caller's path
SELECT body FROM caller_note_bodies()
--> { body: string }

--# then a function called by a SECURITY DEFINER function reads the owner's path
SELECT body FROM wrapped_note_bodies()
--> { body: string | null }

--# when a SECURITY DEFINER function has no search_path of its own
--# then "$user" in the session's path is the owner, so body is nullable
SELECT body FROM inherited_note_bodies()
--> { body: string | null }

--# when two functions read one view, and only one is SECURITY DEFINER
--# then the view's function reads each caller's path, so only owned is nullable
SELECT listed.body AS listed, owned.body AS owned FROM listed_note_bodies() AS listed, owned_listed_note_bodies() AS owned
--> { listed: string; owned: string | null }

--# when a function's search_path starts with a schema its role may not use
--# then the body reads the next schema's table, so body is nullable
SELECT body FROM vault_note_bodies()
--> { body: string | null }
