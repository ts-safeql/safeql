--# setup
CREATE TABLE member (
  id INTEGER PRIMARY KEY
);

--# when an EXISTS subquery is selected
--# then EXISTS over an empty set is a non-null boolean
SELECT EXISTS(SELECT 1 FROM member WHERE FALSE) AS has_any
--> { has_any: boolean }

--# then an EXISTS without an alias is named exists
SELECT EXISTS(SELECT 1 FROM member)
--> { exists: boolean }
