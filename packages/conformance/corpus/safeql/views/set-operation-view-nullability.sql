--# setup
CREATE TABLE member (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    first_name TEXT NOT NULL
);

CREATE TABLE member_team (
    member_id INT NOT NULL REFERENCES member(id),
    team_id INT NOT NULL
);

CREATE TABLE test_nullability (
  nullable_col TEXT
);

CREATE VIEW v_union AS
        SELECT id FROM member
        UNION
        SELECT team_id FROM member_team;

CREATE VIEW v_union_mixed AS
        SELECT first_name FROM member
        UNION
        SELECT nullable_col FROM test_nullability;

CREATE VIEW v_intersect AS
        SELECT id FROM member
        INTERSECT
        SELECT member_id FROM member_team;

CREATE VIEW v_intersect_mixed AS
        SELECT nullable_col FROM test_nullability
        INTERSECT
        SELECT first_name FROM member;

CREATE VIEW v_intersect_nullable AS
        SELECT nullable_col FROM test_nullability
        INTERSECT
        SELECT nullable_col FROM test_nullability;

CREATE VIEW v_except_left_non_null AS
        SELECT first_name FROM member
        EXCEPT
        SELECT nullable_col FROM test_nullability;

CREATE VIEW v_except_left_nullable AS
        SELECT nullable_col FROM test_nullability
        EXCEPT
        SELECT first_name FROM member;

CREATE VIEW v_union_count AS
        SELECT count(*) AS n FROM member
        UNION ALL
        SELECT count(*) FROM member_team;

--# when a view body is a set operation
--# then a UNION of non-null arms gives a non-null id
SELECT id FROM v_union
--> { id: number }

--# then a UNION with a nullable arm gives a nullable column
SELECT first_name FROM v_union_mixed
--> { first_name: string | null }

--# then an INTERSECT of non-null arms gives a non-null id
SELECT id FROM v_intersect
--> { id: number }

--# then an INTERSECT with one non-null arm gives a non-null column
SELECT nullable_col FROM v_intersect_mixed
--> { nullable_col: string }

--# then an INTERSECT of nullable arms gives a nullable column
SELECT nullable_col FROM v_intersect_nullable
--> { nullable_col: string | null }

--# then an EXCEPT with a non-null left arm gives a non-null column
SELECT first_name FROM v_except_left_non_null
--> { first_name: string }

--# then an EXCEPT with a nullable left arm gives a nullable column
SELECT nullable_col FROM v_except_left_nullable
--> { nullable_col: string | null }

--# then a UNION ALL of count() arms is a non-null string
SELECT n FROM v_union_count
--> { n: string }
