--# setup
CREATE DOMAIN clock_time AS time;

CREATE TABLE request (
  id integer PRIMARY KEY,
  placed_at timestamp NOT NULL,
  due_at timestamptz NOT NULL
);

INSERT INTO request VALUES (1, '2026-01-02 10:30', '2026-01-03 09:00+00'), (2, 'infinity', '-infinity');

--# when a timestamp column is cast to a time
--# then the time is nullable, since an infinite timestamp gives NULL
SELECT placed_at::time AS placed, due_at::timetz AS due, CAST(due_at AS time) AS due_time FROM request
--> { placed: string | null; due: string | null; due_time: string | null }

--# then timetz() called by its name is nullable too
SELECT timetz(due_at) AS due FROM request
--> { due: string | null }

--# then a cast to a domain over time is nullable too
SELECT placed_at::clock_time AS placed FROM request
--> { placed: string | null }

--# then date_trunc() and AT TIME ZONE of the column keep it nullable
SELECT date_trunc('hour', placed_at)::time AS placed_hour, (due_at AT TIME ZONE 'UTC')::time AS due_utc FROM request
--> { placed_hour: string | null; due_utc: string | null }

--# when the timestamp comes from a current-time function
--# then the time is non-null
SELECT now()::time AS a, current_timestamp::timetz AS b, localtimestamp::time AS c, clock_timestamp()::time AS d, statement_timestamp()::clock_time AS e
--> { a: string; b: string; c: string; d: string; e: string }

--# then date_trunc() and AT TIME ZONE of the current time are non-null
SELECT date_trunc('hour', now())::time AS this_hour, (now() AT TIME ZONE 'UTC')::time AS utc
--> { this_hour: string; utc: string }
