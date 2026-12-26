--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  score numeric NOT NULL,
  born date NOT NULL,
  created_at timestamptz NOT NULL,
  left_at timestamptz,
  team_id integer
);

CREATE DOMAIN day_text AS text CHECK (VALUE ~ '^\d{4}-\d\d-\d\d$');

CREATE TABLE request (
  id integer PRIMARY KEY,
  starts_on text NOT NULL CHECK (starts_on ~ '^\d{4}-\d\d-\d\d$'),
  ends_on text CHECK (ends_on ~ '^\d{4}-\d\d-\d\d$'),
  due_on day_text NOT NULL
);

INSERT INTO member VALUES
  (1, 7.5, '1990-05-01', '2024-01-31 10:00Z', NULL, NULL),
  (2, 6, '1985-01-31', '2024-01-31 12:00Z', '2024-02-01 09:00Z', 7);
INSERT INTO request VALUES
  (1, '2024-03-01', NULL, '2024-03-10'),
  (2, '2024-04-01', '2024-04-05', '2024-04-10');

--# when a not-null column is converted by the function of a cast
--# then date() of a timestamptz column is non-null
SELECT date(created_at) FROM member
--> { date: Date }

--# then date() of the column is non-null in a query grouped by it
SELECT date(created_at) AS day, count(*) AS members FROM member GROUP BY date(created_at)
--> { day: Date; members: string }

--# then the result of date() in FROM is non-null
SELECT m.id, day FROM member m, date(m.created_at) AS day
--> { id: number; day: Date }

--# then int4(), float8() and timestamptz() are non-null
SELECT int4(score) AS points, float8(score) AS score, timestamptz(born) AS born_at FROM member
--> { points: number; score: number; born_at: Date }

--# when a nullable column is converted by the function of a cast
--# then the result is nullable
SELECT date(left_at) AS left_on FROM member
--> { left_on: Date | null }

--# then the result in FROM is nullable
SELECT m.id, left_on FROM member m, date(m.left_at) AS left_on
--> { id: number; left_on: Date | null }

--# then the column is non-null when WHERE compares the result
SELECT left_at FROM member WHERE date(left_at) >= '2024-01-01'
--> { left_at: Date }

--# when the converted column is grouped by ROLLUP
--# then the result is nullable, since the total row has no day
SELECT date(created_at) AS day, count(*) AS members FROM member GROUP BY ROLLUP (date(created_at))
--> { day: Date | null; members: string }

--# when a type name is called to convert a value through its text
--# then date() of a literal is non-null
SELECT date('2024-01-01') AS day
--> { day: Date }

--# then date() of NULL is nullable
SELECT date(NULL) AS day
--> { day: Date | null }

--# then date() of a not-null text column is non-null
SELECT date(starts_on) AS starts, date(due_on) AS due FROM request
--> { starts: Date; due: Date }

--# then text() of a not-null number is non-null
SELECT text(id) AS id, pg_catalog.text(score) AS score FROM member
--> { id: string; score: string }

--# then the results in FROM are non-null
SELECT r.id, starts, label FROM request r, date(r.starts_on) AS starts, text(r.id) AS label
--> { id: number; starts: Date; label: string }

--# then date() of a nullable text column is nullable
SELECT date(ends_on) AS ends FROM request
--> { ends: Date | null }

--# then the column is non-null when WHERE compares the result
SELECT team_id FROM member WHERE text(team_id) = '7'
--> { team_id: number }
