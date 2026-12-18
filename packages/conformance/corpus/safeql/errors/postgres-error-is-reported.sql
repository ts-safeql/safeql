--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL
);

--# when Postgres rejects the query
--# then the query fails with the error for comparing text to an integer
SELECT id FROM member WHERE first_name = 1
--> !! postgres-error: operator does not exist: text = integer

--# then the query fails with the syntax error at the end of input
SELECT id FROM member WHERE
--> !! postgres-error: syntax error at end of input
