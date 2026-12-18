--# setup
CREATE TYPE flag AS ENUM ('on', 'off');
CREATE FUNCTION off_to_false(flag) RETURNS boolean LANGUAGE sql AS $$ SELECT CASE $1::text WHEN 'off' THEN false END $$;
CREATE FUNCTION no_flag(boolean) RETURNS flag LANGUAGE sql AS $$ SELECT NULL::flag $$;
CREATE CAST (flag AS boolean) WITH FUNCTION off_to_false(flag) AS IMPLICIT;
CREATE CAST (boolean AS flag) WITH FUNCTION no_flag(boolean) AS IMPLICIT;
CREATE TYPE light AS ENUM ('on');
CREATE FUNCTION light_to_flag(light) RETURNS flag LANGUAGE sql AS $$ SELECT NULL::flag $$;
CREATE FUNCTION flag_to_light(flag) RETURNS light LANGUAGE sql AS $$ SELECT NULL::light $$;
CREATE CAST (light AS flag) WITH FUNCTION light_to_flag(light) AS IMPLICIT;
CREATE CAST (flag AS light) WITH FUNCTION flag_to_light(flag) AS IMPLICIT;
CREATE TABLE feature (state flag NOT NULL);
CREATE TABLE lamp (lit light NOT NULL);
INSERT INTO feature VALUES ('on'), ('off');
INSERT INTO lamp VALUES ('on');

--# when user casts turn a type into boolean and back
--# then AND and NOT over that type can be null
SELECT NOT state AS disabled, state AND true AS enabled FROM feature
--> { disabled: boolean | null; enabled: boolean | null }

--# when user casts turn two enums into each other
--# then a recursive query over both can be null
WITH RECURSIVE step AS (SELECT 'on'::flag AS state UNION SELECT lit FROM step, lamp) SELECT state::text AS state FROM step
--> { state: string | null }
