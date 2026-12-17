--# setup

CREATE TYPE seniority AS ENUM ('junior', 'mid', 'senior', 'principal');
CREATE DOMAIN work_email AS text CHECK (VALUE LIKE '%@%');

CREATE TABLE team (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  team_id int REFERENCES team (id),
  full_name text NOT NULL,
  email work_email NOT NULL,
  title text,
  salary numeric(12, 2),
  skills text[] NOT NULL DEFAULT '{}',
  levels seniority[] NOT NULL DEFAULT '{}',
  leave_dates date[],
  left_on date
);

insert into member (full_name, email, skills) values ('Ann', 'ann@example.com', '{sql,go,rust,c}');

--# when unnest() takes a NOT NULL array column
--# then unnest() of a text[] column is non-null text
SELECT e.id, unnest(e.skills) AS skill
FROM member e
--> { id: number; skill: string }

--# when unnest() takes an ARRAY[] constructor
--# then a NULL literal element makes the unnested value nullable
SELECT unnest(ARRAY['a', NULL, 'c']) AS letter
--> { letter: 'a' | 'c' | null }

--# then text literals keep their values in a select list and in FROM
SELECT unnest(ARRAY['a', 'b']) AS listed, t.letter
FROM unnest(ARRAY['c', 'd']) AS t(letter)
--> { listed: 'a' | 'b'; letter: 'c' | 'd' }

--# then a nullable column in ARRAY[] makes the unnested value nullable
SELECT unnest(ARRAY[e.title, e.full_name]) AS label
FROM member e
--> { label: string | null }

--# then not-null columns in ARRAY[] give a non-null unnested value
SELECT unnest(ARRAY[e.full_name, e.email]) AS label
FROM member e
--> { label: string }

--# then unnest() of a 2D literal with NULL is nullable
SELECT unnest(ARRAY[[1, 2], [3, NULL]]) AS cell
--> { cell: number | null }

--# then unnest() of a 2D literal without NULL is a non-null number
SELECT unnest(ARRAY[[1,2],[3,4]]) as unnested_int
--> { unnested_int: number }

--# when unnest() takes a function result, cast or subquery
--# then unnest() of array_agg() of a nullable column is nullable
SELECT unnest(array_agg(e.salary)) AS salary
FROM member e
--> { salary: string | null }

--# then unnest() of an empty int[] is a non-null number
SELECT unnest('{}'::int[]) AS n
--> { n: number }

--# then unnest() of an ARRAY() subquery of a nullable column is nullable
SELECT d.id, unnest(ARRAY(SELECT e.left_on FROM member e WHERE e.team_id = d.id)) AS left_on
FROM team d
--> { id: number; left_on: Date | null }

--# then unnest() of enum_range() gives the enum labels
SELECT unnest(enum_range(NULL::seniority)) AS level
--> { level: 'junior' | 'mid' | 'senior' | 'principal' }

--# then unnest() of string_to_array() is non-null text
SELECT unnest(string_to_array(e.title, ' ')) AS word
FROM member e
--> { word: string }

--# when unnest() takes a date[] or enum[] column
--# then unnest() of a date[] column that allows NULL is a non-null Date
SELECT unnest(e.leave_dates) AS leave_date
FROM member e
--> { leave_date: Date }

--# then unnest() of an enum[] column gives the enum labels
SELECT unnest(e.levels) AS level
FROM member e
--> { level: 'junior' | 'mid' | 'senior' | 'principal' }

--# when two set-returning calls share a select list
--# then each is nullable, since the shorter one is padded with NULL
SELECT e.id, unnest(e.skills) AS skill, generate_series(1, 3) AS slot
FROM member e
--> { id: number; skill: string | null; slot: number | null }
