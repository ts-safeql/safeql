--# setup
CREATE FUNCTION bigint_to_uuid(bigint) RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';

CREATE CAST (bigint AS uuid) WITH FUNCTION bigint_to_uuid(bigint);

--# when a constant too large for integer goes through a user-defined cast
--# then it is read as a bigint, so the cast from bigint makes it nullable
SELECT 3000000000::uuid AS id
--> { id: string | null }
