--# setup

CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE member (
  first_name text NOT NULL,
  team_id integer,
  nickname text
);

CREATE TABLE test_nullability (
  nullable_col text
);

--# when an IS NULL or IS NOT NULL check guards a column
--# then an optional column checked with IS NOT NULL in WHERE is non-null
SELECT nullable_col FROM test_nullability WHERE nullable_col IS NOT NULL
--> { nullable_col: string }
