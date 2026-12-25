--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  score numeric NOT NULL,
  born date NOT NULL,
  created_at timestamptz NOT NULL,
  left_at timestamptz
);

INSERT INTO member VALUES
  (1, 7.5, '1990-05-01', '2024-01-31 10:00Z', NULL),
  (2, 6, '1985-01-31', '2024-01-31 12:00Z', '2024-02-01 09:00Z');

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
