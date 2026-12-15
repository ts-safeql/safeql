--# setup
CREATE TABLE grid (
  id integer PRIMARY KEY,
  fill integer,
  dims integer[]
);

INSERT INTO grid VALUES (1, 7, ARRAY[2]), (2, NULL, ARRAY[1]);

--# when array_fill() takes a value and dimensions from columns without NOT NULL
--# then it returns an array, since NULL dimensions raise an error
SELECT array_fill(fill, dims) AS cells FROM grid
--> { cells: (number | null)[] }
