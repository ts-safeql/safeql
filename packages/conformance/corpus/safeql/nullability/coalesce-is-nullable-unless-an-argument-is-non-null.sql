--# setup
CREATE TABLE test_nullability (
  nullable_col text
);

--# when COALESCE takes a nullable column
--# then COALESCE of only nullable arguments is nullable
SELECT coalesce(nullable_col, nullable_col) AS c FROM test_nullability
--> { c: string | null }

--# then a non-null literal argument makes COALESCE non-null
SELECT coalesce(nullable_col, 'x') AS c FROM test_nullability
--> { c: string }

--# then a NULL followed by a non-null argument makes COALESCE non-null
SELECT coalesce(nullable_col, NULL, 'x') AS c FROM test_nullability
--> { c: string }

--# then a leading NULL argument leaves COALESCE nullable
SELECT coalesce(NULL, nullable_col) AS c FROM test_nullability
--> { c: string | null }

--# then a NULL::text argument leaves COALESCE nullable
SELECT coalesce(nullable_col, NULL::text) AS c FROM test_nullability
--> { c: string | null }
