--# setup
CREATE FUNCTION pick(text) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;
CREATE FUNCTION pick(varchar) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE TABLE item (sold boolean NOT NULL, title text NOT NULL, code varchar(9) NOT NULL);

--# when a CASE mixes text and varchar
--# then the type of its ELSE decides which function is called
SELECT jsonb_build_object('code', pick(CASE WHEN i.sold THEN i.title ELSE i.code END), 'title', pick(CASE WHEN i.sold THEN i.code ELSE i.title END)) AS picked FROM item i
--> { picked: { code: boolean | null; title: number | null } }
