--# setup
CREATE EXTENSION hstore;

--# when the hstore extension's each() is called in FROM
--# then the key is never null and the value is nullable
SELECT key, value FROM each('a=>NULL'::hstore)
--> { key: string; value: string | null }
