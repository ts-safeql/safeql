--# setup
CREATE TABLE member (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY
);

--# when a column is compared with = ANY of an array parameter
--# then id is a non-null number
SELECT id FROM member WHERE id = ANY($1::int[])
--> { id: number }

--# when values are compared
--# then = gives a boolean
SELECT 1 = 1
--> { '?column?': boolean }

--# then <> gives a boolean
SELECT 1 <> 2
--> { '?column?': boolean }

--# then < gives a boolean
SELECT 1 < 2
--> { '?column?': boolean }

--# then <= gives a boolean
SELECT 1 <= 2
--> { '?column?': boolean }

--# then > gives a boolean
SELECT 1 > 2
--> { '?column?': boolean }

--# then >= gives a boolean
SELECT 1 >= 2
--> { '?column?': boolean }

--# then IS DISTINCT FROM gives a boolean
SELECT 'foo' IS DISTINCT FROM 'bar'
--> { '?column?': boolean }

--# then IS NOT DISTINCT FROM gives a boolean
SELECT 'foo' IS NOT DISTINCT FROM 'bar'
--> { '?column?': boolean }

--# when booleans are combined
--# then AND gives a boolean
SELECT true AND false
--> { '?column?': boolean }

--# then OR gives a boolean
SELECT true OR false
--> { '?column?': boolean }
