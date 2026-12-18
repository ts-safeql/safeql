--# setup
CREATE TABLE item (
  id integer PRIMARY KEY,
  title text NOT NULL,
  note text
);

INSERT INTO item VALUES (1, 'a', NULL);

--# when two row constructors are compared
--# then = over rows with a nullable field is nullable
SELECT ROW(id, note) = ROW(1, 'x') AS same FROM item
--> { same: boolean | null }

--# then IN and BETWEEN over rows with a nullable field are nullable
SELECT
  ROW(id, note) IN (ROW(1, 'x')) AS listed,
  ROW(id, note) BETWEEN ROW(1, 'a') AND ROW(1, 'z') AS ranged
FROM item
--> { listed: boolean | null; ranged: boolean | null }

--# then = over rows of non-null fields is non-null
SELECT ROW(id, title) = ROW(1, 'a') AS same FROM item
--> { same: boolean }
