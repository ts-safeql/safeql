--# setup
CREATE TABLE member (id INT, name TEXT, email TEXT, required TEXT);
CREATE TABLE team (id SERIAL PRIMARY KEY, name TEXT NOT NULL, required TEXT NOT NULL);
CREATE TABLE note (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  optional TEXT
);

INSERT INTO member VALUES (-1, 'a', NULL, 'r');

--# when INSERT SELECT maps source columns to target columns
--# then omitting a required target column fails on the not-null constraint
INSERT INTO team (id, name) SELECT id, name FROM member
--> !! postgres-error: null value in column "required" violates not-null constraint\nHint: Column "required" is not nullable and has no default value.

--# then name and required are non-null from the NOT NULL target columns
INSERT INTO team (name, required) SELECT name, required FROM member RETURNING *
--> { id: number; name: string; required: string }

--# then a SELECT without a column list returns email and optional as nullable
INSERT INTO note SELECT id, name, email FROM member RETURNING *
--> { id: number; name: string; email: string | null; optional: string | null }
