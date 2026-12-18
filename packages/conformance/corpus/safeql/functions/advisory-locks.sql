--# setup

CREATE TABLE member (first_name text NOT NULL, middle_name text);
INSERT INTO member (first_name, middle_name) VALUES ('Ada', NULL), ('Grace', 'Brewster');

CREATE SCHEMA jobs;
CREATE FUNCTION jobs.pg_try_advisory_lock(bigint) RETURNS boolean LANGUAGE sql AS 'SELECT CASE WHEN $1 > 0 THEN true END';

--# when an advisory lock is tried or released
--# then the result for a constant key is non-null
SELECT pg_try_advisory_xact_lock(1::bigint) AS one_key, pg_try_advisory_xact_lock_shared(1, 2) AS two_keys
--> { one_key: boolean; two_keys: boolean }

--# then trying and releasing a session lock are non-null
SELECT pg_try_advisory_lock(7) AS locked, pg_advisory_unlock(7) AS unlocked
--> { locked: boolean; unlocked: boolean }

--# then the result for a hashed NOT NULL column is non-null
SELECT pg_try_advisory_xact_lock(hashtextextended(first_name, 0)) AS long_hash, pg_try_advisory_xact_lock(hashtext(first_name)) AS short_hash FROM member
--> { long_hash: boolean; short_hash: boolean }

--# then the result for a hashed nullable column is nullable
SELECT pg_try_advisory_xact_lock(hashtextextended(middle_name, 0)) AS locked FROM member
--> { locked: boolean | null }

--# then a user function with the same name in another schema is nullable
SELECT jobs.pg_try_advisory_lock(key) AS locked FROM (VALUES (0), (1)) AS keys (key)
--> { locked: boolean | null }
