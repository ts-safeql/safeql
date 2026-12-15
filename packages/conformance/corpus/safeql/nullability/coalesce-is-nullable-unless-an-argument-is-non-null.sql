--# setup
CREATE TABLE test_nullability (
  nullable_col text
);

--# when COALESCE takes a nullable column
--# then a non-null literal argument makes COALESCE non-null
SELECT coalesce(nullable_col, 'x') AS c FROM test_nullability
--> { c: string }

--# then a NULL followed by a non-null argument makes COALESCE non-null
SELECT coalesce(nullable_col, NULL, 'x') AS c FROM test_nullability
--> { c: string }
