--# setup
CREATE TABLE member (score double precision);

--# when count() results are added
--# then count() plus count() is a bigint string
SELECT count(1) + count(1)
--> { '?column?': string }

--# then count() plus an integer is a bigint string
SELECT count(1) + 1
--> { '?column?': string }

--# when integers are combined with arithmetic operators
--# then + gives a number
SELECT 1 + 2
--> { '?column?': number }

--# then - gives a number
SELECT 1 - 2
--> { '?column?': number }

--# then * gives a number
SELECT 2 * 3
--> { '?column?': number }

--# then / gives a number
SELECT 4 / 2
--> { '?column?': number }

--# then % gives a number
SELECT 5 % 2
--> { '?column?': number }

--# when an exponent or root operator is applied
--# then ^ gives a float8 number
SELECT 2 ^ 3
--> { '?column?': number }

--# then |/ of an integer gives a float8 number
SELECT |/ 16
--> { '?column?': number }

--# then ||/ of an integer gives a float8 number
SELECT ||/ 27
--> { '?column?': number }

--# then |/ of NULL is nullable
SELECT |/ NULL
--> { '?column?': number | null }

--# then |/ of a nullable column is nullable
SELECT |/ score FROM member
--> { '?column?': number | null }
