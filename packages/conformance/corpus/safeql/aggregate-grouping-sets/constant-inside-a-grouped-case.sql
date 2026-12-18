--# setup
CREATE TABLE member (
  id int PRIMARY KEY
);

INSERT INTO member VALUES (1);

--# when a CASE result repeats a constant that GROUPING SETS leave out of a set
--# then the CASE is a non-null union, as only a whole grouped target is nulled
SELECT CASE WHEN count(*) > 0 THEN 'x'::text ELSE 'y' END AS label FROM member GROUP BY GROUPING SETS (('x'::text), ())
--> { label: 'x' | 'y' }
