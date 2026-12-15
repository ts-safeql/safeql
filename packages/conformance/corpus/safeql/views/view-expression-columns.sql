--# setup
CREATE TABLE member (
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL
);

CREATE TABLE test_nullability (
  nullable_col TEXT
);

CREATE VIEW v_count_unaliased AS SELECT count(*) FROM member;

CREATE VIEW v_name AS SELECT first_name || last_name AS full_name FROM member;

CREATE VIEW v_coalesce AS SELECT coalesce(nullable_col, 'x') AS c FROM test_nullability;

CREATE VIEW v_maybe AS SELECT nullif(first_name, 'x') AS maybe FROM member;

--# when a view column is an expression
--# then a nullif() column is nullable
SELECT maybe FROM v_maybe
--> { maybe: string | null }
