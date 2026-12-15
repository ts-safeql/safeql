--# setup
CREATE DOMAIN tag AS text;

CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  code tag
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  team_id integer,
  code tag
);

CREATE FUNCTION tag_same(a tag, b tag) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$ SELECT a::text IS NOT DISTINCT FROM b::text $$;
CREATE OPERATOR = (LEFTARG = tag, RIGHTARG = tag, FUNCTION = tag_same);

--# when a user = operator returns true for two NULLs
--# then the left joined team columns are nullable after WHERE t.code = m.code
SELECT m.id, t.name, t.id AS team FROM member m LEFT JOIN team t ON t.id = m.team_id WHERE t.code = m.code
--> { id: number; name: string | null; team: number | null }

--# then code is nullable after WHERE code = code
SELECT code FROM member WHERE code = code
--> { code: string | null }
