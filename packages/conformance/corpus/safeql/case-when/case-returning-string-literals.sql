--# setup
CREATE TABLE member (
    id INTEGER PRIMARY KEY
);

--# when CASE arms return string literals
--# then the column is a union of the literals
SELECT
        CASE
          WHEN id = 1 THEN 'one'
          WHEN id = 2 THEN 'two'
          ELSE 'other'
        END as name
      FROM member
--> { name: 'one' | 'two' | 'other' }

--# then an ELSE NULL arm adds null to the union
SELECT
        CASE
          WHEN id = 1 THEN 'one'
          WHEN id = 2 THEN 'two'
          ELSE NULL
        END as name
      FROM member
--> { name: 'one' | 'two' | null }

--# then a missing ELSE adds null to the union
SELECT
        CASE
          WHEN id = 1 THEN 'one'
          WHEN id = 2 THEN 'two'
        END as name
      FROM member
--> { name: 'one' | 'two' | null }
