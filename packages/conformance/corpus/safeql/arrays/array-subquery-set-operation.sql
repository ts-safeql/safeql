--# setup
CREATE TABLE item (
  id int PRIMARY KEY,
  stock int NOT NULL
);

INSERT INTO item VALUES (1, 5);

--# when ARRAY() wraps a UNION of not-null arms
--# then scalars give a number array and arrays a 2D one, all non-null
SELECT ARRAY(SELECT stock FROM item UNION SELECT 2) AS stocks, ARRAY(SELECT ARRAY[stock] FROM item UNION ALL SELECT ARRAY[3]) AS grid
--> { stocks: number[]; grid: number[][] }

--# when ARRAY() wraps a UNION ALL with a nullable arm
--# then its elements are nullable numbers
SELECT ARRAY(SELECT 1 UNION ALL SELECT NULL::int) AS values
--> { values: (number | null)[] }

--# when ARRAY() wraps a subquery of an array that holds a NULL
--# then it is a 2D array of nullable numbers
SELECT ARRAY(SELECT ARRAY[stock, NULL] FROM item) AS grid
--> { grid: (number | null)[][] }
