-- A declared array column is typed with one array level.
--
-- Postgres lets an int[] column hold arrays of any depth. Typing that strictly would make every array
-- column unknown[], and nested arrays in columns are rare.

--# setup
CREATE TABLE item (
  cells int[] NOT NULL
);

INSERT INTO item VALUES ('{{1,2},{3,4}}');

--# when an int[] column holds a two-dimensional array
--# then the column is typed number[], with one array level
select cells from item
--> { cells: number[] }
