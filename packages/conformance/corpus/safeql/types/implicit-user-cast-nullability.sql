--# setup
CREATE TYPE mood AS ENUM ('ok');
CREATE TYPE feeling AS ENUM ('ok');
CREATE FUNCTION no_mood(feeling) RETURNS mood LANGUAGE sql AS $$ SELECT NULL::mood $$;
CREATE CAST (feeling AS mood) WITH FUNCTION no_mood(feeling) AS IMPLICIT;
CREATE DOMAIN daily_feeling AS feeling;
CREATE DOMAIN morning_feeling AS daily_feeling;
CREATE TABLE morning (id int NOT NULL, mood feeling NOT NULL);
CREATE TABLE evening (id int NOT NULL, mood mood NOT NULL);
INSERT INTO morning VALUES (1, 'ok');
INSERT INTO evening VALUES (2, 'ok');
CREATE TYPE answer AS (score int);
CREATE FUNCTION no_answer(answer) RETURNS boolean LANGUAGE sql AS $$ SELECT NULL::boolean $$;
CREATE CAST (answer AS boolean) WITH FUNCTION no_answer(answer) AS IMPLICIT;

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

--# then a recursive query can be null
WITH RECURSIVE day AS (SELECT 'ok'::mood AS mood UNION SELECT 'ok'::feeling FROM day) SELECT mood FROM day
--> { mood: 'ok' | null }

--# then a domain and the type under it are one type
SELECT CASE WHEN true THEN 'ok'::daily_feeling ELSE 'ok'::feeling END AS feeling
--> { feeling: 'ok' }

--# then a domain over a domain can be null too
SELECT CASE WHEN true THEN 'ok'::morning_feeling ELSE 'ok'::mood END AS mood
--> { mood: 'ok' | null }

--# then COALESCE over both sides of a FULL JOIN can be null
SELECT COALESCE(m.mood, e.mood) AS mood, COALESCE(m.id, e.id) AS id
FROM morning m FULL JOIN evening e ON m.id = e.id
--> { mood: 'ok' | null; id: number }

--# when an implicit user cast turns a value into a boolean
--# then AND, OR and NOT can be null
SELECT NOT ROW(1)::answer AS refused, ROW(1)::answer AND true AS agreed, ROW(1)::answer IS TRUE AS sure
--> { refused: boolean | null; agreed: boolean | null; sure: boolean }
