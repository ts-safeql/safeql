--# setup
CREATE FUNCTION flag_to_bigint(boolean) RETURNS bigint LANGUAGE sql AS 'SELECT NULL::bigint';

CREATE CAST (boolean AS bigint) WITH FUNCTION flag_to_bigint(boolean);

--# when a constant goes through a user-defined cast that returns NULL
--# then the cast constant is nullable
SELECT true::bigint AS flag
--> { flag: string | null }

--# then a CASE of such constants is nullable
SELECT CASE WHEN true THEN true::bigint ELSE false::bigint END AS flag
--> { flag: string | null }

--# then a decimal constant cast to bigint is non-null, as that cast is built in
SELECT 1.5::bigint AS whole
--> { whole: string }
