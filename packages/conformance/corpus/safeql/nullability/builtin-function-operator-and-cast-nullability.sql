--# setup

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  last_name text NOT NULL,
  nickname text,
  tags text[] NOT NULL,
  seats int4range NOT NULL,
  joined_at timestamp NOT NULL,
  joined_on date NOT NULL,
  starts_at time NOT NULL,
  salary numeric NOT NULL,
  expires_at timestamptz NOT NULL
);

--# when a column passes through a built-in function, operator or cast
--# then operators over non-null operands are non-null
SELECT id + 1 AS next_id, first_name || ' ' || last_name AS full_name, salary * 2 AS double_salary, -id AS negated, id % 3 AS bucket, joined_on + 1 AS next_day, tags || 'x'::text AS more_tags, first_name = last_name AS same FROM member
--> { next_id: number; full_name: string; double_salary: string; negated: number; bucket: number; next_day: Date; more_tags: string[]; same: boolean }
