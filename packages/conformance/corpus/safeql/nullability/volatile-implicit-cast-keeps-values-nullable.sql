--# setup
CREATE TYPE mood AS ENUM ('sad', 'calm');
CREATE TYPE feeling AS ENUM ('sad', 'calm');

CREATE TABLE note (
  id integer PRIMARY KEY,
  mood mood NOT NULL,
  feeling feeling
);

CREATE SEQUENCE pick;

CREATE FUNCTION picked_feeling(p_mood mood) RETURNS feeling
  LANGUAGE sql VOLATILE AS $$ SELECT CASE WHEN nextval('pick') % 5 < 3 THEN 'sad'::feeling END $$;

CREATE CAST (mood AS feeling) WITH FUNCTION picked_feeling(mood) AS IMPLICIT;

CREATE FUNCTION picked_flag(p_mood mood) RETURNS boolean
  LANGUAGE sql VOLATILE AS $$ SELECT nextval('pick') % 5 < 3 $$;

CREATE CAST (mood AS boolean) WITH FUNCTION picked_flag(mood) AS IMPLICIT;

CREATE FUNCTION feeling_name(p_feeling feeling) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$ SELECT p_feeling::text $$;

INSERT INTO note SELECT n, 'sad', NULL FROM generate_series(1, 12) AS n;

--# when an implicit cast runs a volatile function
--# then a call that casts its argument stays nullable under WHERE
SELECT feeling_name(mood) AS name FROM note WHERE feeling_name(mood) IS NOT NULL
--> { name: string | null }

--# then a COALESCE that casts an arm stays nullable under WHERE
SELECT coalesce(feeling, mood) AS feeling FROM note WHERE coalesce(feeling, mood) IS NOT NULL
--> { feeling: 'sad' | 'calm' | null }

--# then a repeated aggregate whose FILTER casts to boolean stays nullable
SELECT array_agg(id) FILTER (WHERE mood) AS ids FROM note GROUP BY id HAVING array_agg(id) FILTER (WHERE mood) IS NOT NULL
--> { ids: number[] | null }
