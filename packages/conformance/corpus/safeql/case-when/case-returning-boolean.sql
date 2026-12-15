--# setup
CREATE TABLE member (
    id INTEGER PRIMARY KEY
);

--# when CASE arms return booleans
--# then literal true and false arms give a non-null boolean
SELECT CASE WHEN 1 = 1 THEN true ELSE false END
--> { case: boolean }

--# then IS NOT NULL and IS NULL arms give a non-null boolean
SELECT
        CASE WHEN member.id > 0
          THEN member.id IS NOT NULL
          ELSE member.id IS NULL
        END
      FROM member
--> { case: boolean }

--# then an ELSE NULL arm makes the boolean nullable
SELECT
        CASE
          WHEN TRUE THEN records.value = 1
          ELSE NULL
        END AS result
      FROM
        (VALUES (1)) AS records (value)
--> { result: boolean | null }
--~ result is never null: WHEN TRUE takes the first arm, and value is 1
