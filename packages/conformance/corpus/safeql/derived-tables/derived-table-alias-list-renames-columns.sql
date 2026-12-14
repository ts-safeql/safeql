--# setup

CREATE TABLE item (
  name text NOT NULL,
  floor integer
);

--# when a derived table has a column alias list
--# then swapped aliases give a the nullable floor and b the name string
SELECT x.a, x.b FROM (SELECT name, floor FROM item) AS x (b, a)
--> { a: number | null; b: string }

--# then a short alias list renames only the leading column
SELECT x.label, x.floor FROM (SELECT name, floor FROM item) AS x (label)
--> { label: string; floor: number | null }
