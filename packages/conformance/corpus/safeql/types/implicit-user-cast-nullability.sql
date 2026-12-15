--# setup
CREATE TYPE mood AS ENUM ('ok');
CREATE TYPE feeling AS ENUM ('ok');
CREATE FUNCTION no_mood(feeling) RETURNS mood LANGUAGE sql AS $$ SELECT NULL::mood $$;
CREATE CAST (feeling AS mood) WITH FUNCTION no_mood(feeling) AS IMPLICIT;

--# when an implicit user cast turns a value into the type of the others
--# then CASE and GREATEST can be null
SELECT
  CASE WHEN true THEN 'ok'::feeling ELSE 'ok'::mood END AS picked,
  GREATEST('ok'::feeling, NULL::mood) AS largest
--> { picked: 'ok' | null; largest: 'ok' | null }

--# then COALESCE is never null when another argument is not null
SELECT COALESCE('ok'::feeling, 'ok'::mood) AS mood
--> { mood: 'ok' }

--# then a UNION can be null
SELECT 'ok'::feeling AS mood UNION ALL SELECT 'ok'::mood
--> { mood: 'ok' | null }

--# then VALUES can be null
VALUES ('ok'::mood), ('ok'::feeling)
--> { column1: 'ok' | null }

--# then values of one type are never null
SELECT CASE WHEN true THEN 'ok'::feeling ELSE 'ok'::feeling END AS feeling
--> { feeling: 'ok' }
