--# setup

CREATE TABLE member (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    nickname TEXT
);

CREATE TABLE team (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE test_jsonb (
  id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  nullable_col TEXT
);

insert into test_jsonb (nullable_col) values (null);

--# when a query reads from a derived table
--# then a column read through a star derived table is a non-null number
SELECT subselect.id FROM (SELECT * FROM member) AS subselect
--> { id: number }

--# then a CASE column with ELSE NULL is nullable
SELECT sub.value
      FROM (
        SELECT CASE WHEN member.nickname IS NULL THEN member.first_name ELSE NULL END AS value FROM member
      ) AS sub;
--> { value: string | null }

--# then a nullable source column is nullable after an inner join
SELECT sub.nullable_col
      FROM team
      INNER JOIN (SELECT id, nullable_col FROM test_jsonb) sub ON sub.id = team.id
--> { nullable_col: string | null }
