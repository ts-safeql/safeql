--# setup
CREATE FUNCTION find_ranks(int, VARIADIC text[]) RETURNS int LANGUAGE sql AS 'SELECT 1';
CREATE FUNCTION find_ranks(bigint) RETURNS SETOF int LANGUAGE sql AS 'SELECT 1 WHERE false';
CREATE FUNCTION list_ranks(int, VARIADIC text[]) RETURNS int LANGUAGE sql AS 'SELECT 1';
CREATE FUNCTION list_ranks(bigint) RETURNS SETOF int LANGUAGE sql AS 'VALUES (1), (2)';
CREATE FUNCTION get_rank(int, VARIADIC text[] DEFAULT '{}') RETURNS int LANGUAGE sql AS 'SELECT 1';
CREATE FUNCTION get_rank(bigint) RETURNS SETOF int LANGUAGE sql AS 'SELECT 1 WHERE false';

--# when a call leaves out the VARIADIC argument that one form of a function needs
--# then the form that returns a set is called, and it can leave no row
SELECT (SELECT 'ok' ORDER BY find_ranks(1)) AS v
--> { v: 'ok' | null }

--# then the form that returns a set pads the elements next to it with a null
SELECT unnest(ARRAY['x']) AS x, list_ranks(1) AS rank
--> { x: 'x' | null; rank: number | null }
--~ rank is never null: a user function's body is not read

--# when a call gives the VARIADIC argument, or it has a default
--# then the form that returns one value is called
SELECT (SELECT 'ok' ORDER BY find_ranks(1, 'a')) AS given, (SELECT 'ok' ORDER BY get_rank(1)) AS left_out
--> { given: 'ok'; left_out: 'ok' }
