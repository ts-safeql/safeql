--# setup
CREATE TABLE span (
  id integer PRIMARY KEY,
  lo integer,
  hi integer
);

INSERT INTO span VALUES (1, NULL, 3), (2, 1, NULL), (3, 9, 9);

--# when NOT BETWEEN has a bound from a column without NOT NULL
--# then the bound is nullable, as the other bound alone can make the test true
SELECT lo FROM span WHERE 5 NOT BETWEEN lo AND 3
--> { lo: number | null }

--# then the tested value is a non-null number
SELECT hi FROM span WHERE hi NOT BETWEEN 1 AND 5
--> { hi: number }

--# when NOT BETWEEN SYMMETRIC has bounds from columns without NOT NULL
--# then both bounds are non-null numbers, as a NULL bound never makes it true
SELECT lo, hi FROM span WHERE 5 NOT BETWEEN SYMMETRIC lo AND hi
--> { lo: number; hi: number }
