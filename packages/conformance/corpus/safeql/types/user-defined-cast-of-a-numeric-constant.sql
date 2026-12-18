--# setup
CREATE FUNCTION numeric_to_uuid(numeric) RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';

CREATE CAST (numeric AS uuid) WITH FUNCTION numeric_to_uuid(numeric);

--# when a number constant goes through a user-defined cast from numeric
--# then a decimal constant is nullable
SELECT 1.5::uuid AS id
--> { id: string | null }

--# then a whole number too large for bigint is nullable
SELECT 99999999999999999999::uuid AS id
--> { id: string | null }
