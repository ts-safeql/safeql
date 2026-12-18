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

CREATE VIEW v_member AS SELECT id, first_name FROM member;

CREATE VIEW v_nullable AS SELECT nullable_col FROM test_nullability;

CREATE VIEW v_member_aliased AS SELECT id AS member_id FROM member;

CREATE VIEW v_join AS
        SELECT m.id AS mid, mt.team_id AS tid
        FROM member m
        LEFT JOIN member_team mt ON mt.member_id = m.id;

--# when a view selects table columns
--# then NOT NULL table columns are non-null in the view
SELECT id, first_name FROM v_member
--> { id: number; first_name: string }

--# then a nullable table column is nullable in the view
SELECT nullable_col FROM v_nullable
--> { nullable_col: string | null }

--# then an aliased view column is a non-null number under its alias
SELECT member_id FROM v_member_aliased
--> { member_id: number }

--# then a LEFT JOIN in the view makes the joined tid nullable
SELECT mid, tid FROM v_join
--> { mid: number; tid: number | null }
