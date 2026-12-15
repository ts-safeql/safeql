--# setup
CREATE TABLE table1 (
  name INTEGER NOT NULL
);

CREATE SCHEMA schema1;

CREATE TABLE schema1.table1 (
  name TEXT NOT NULL
);

CREATE SCHEMA schema2;

CREATE TABLE schema2.table1 (
  name TEXT
);

--# when tables of the same name exist in several schemas
--# then an unqualified table1 is public.table1, whose name is a number
SELECT name FROM table1
--> { name: number }

--# then the name column of schema1.table1 is a non-null string
SELECT name FROM schema1.table1
--> { name: string }

--# then the name column of schema2.table1 is nullable
SELECT name FROM schema2.table1
--> { name: string | null }
