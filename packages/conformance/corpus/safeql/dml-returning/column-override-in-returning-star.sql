--# options {"overrides":{"columns":{"test_tbl.test_col":"Overriden"}}}

--# setup
CREATE TABLE test_tbl (test_col TEXT NOT NULL);

--# when a returned column has a column type override
--# then test_col from RETURNING * has the override type Overriden
INSERT INTO test_tbl (test_col) VALUES ('abc') RETURNING *
--> { test_col: Overriden }
