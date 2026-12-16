--# options {"overrides":{"columns":{"test_tbl.col":"CustomType"}}}

--# setup
CREATE TABLE test_tbl (col TEXT NOT NULL);

--# when a returned column has a column type override
--# then aliased_col has the override type CustomType
INSERT INTO test_tbl (col) VALUES ('val') RETURNING col AS aliased_col
--> { aliased_col: CustomType }
