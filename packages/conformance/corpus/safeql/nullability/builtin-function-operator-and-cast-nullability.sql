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
  expires_at timestamptz NOT NULL,
  left_at timestamptz
);

--# when a column passes through a built-in function, operator or cast
--# then range bounds from lower() and upper() are nullable
SELECT lower(seats) AS first_seat, upper(seats) AS last_seat, lower('empty'::int4range) AS empty_lower, upper('(,)'::int4range) AS unbounded_upper FROM member
--> { first_seat: number | null; last_seat: number | null; empty_lower: number | null; unbounded_upper: number | null }

--# then to_char() and extract() of a timestamp or date are nullable
SELECT to_char(joined_at, 'YYYY') AS joined_year, extract(month FROM joined_at) AS joined_month, date_part('day', joined_on) AS joined_day, to_char('infinity'::timestamp, 'YYYY') AS never FROM member
--> { joined_year: string | null; joined_month: string | null; joined_day: number | null; never: string | null }

--# then extract() of a field that infinity has is non-null
SELECT extract(epoch FROM expires_at) AS seconds, extract(year FROM joined_on) AS joined_year, date_part('century', joined_at) AS century, extract(epoch FROM 'infinity'::timestamptz) AS endless FROM member
--> { seconds: string; joined_year: string; century: number; endless: string }

--# then extract() of the epoch of a function's result or a difference is non-null
SELECT floor(extract(epoch FROM now()) / 86400)::int AS day, extract(epoch FROM now() - joined_at) AS age, extract(epoch FROM date_trunc('day', expires_at)) AS expiry_day, age(now(), expires_at) AS left_time FROM member
--> { day: number; age: string; expiry_day: string; left_time: string }

--# then extract() and date_part() read a quoted field in any case
SELECT date_part('YEAR', joined_on) AS joined_year, extract('Epoch' FROM expires_at) AS seconds FROM member
--> { joined_year: number; seconds: string }

--# then extract() of a nullable column is nullable
SELECT extract(epoch FROM left_at) AS left_seconds FROM member
--> { left_seconds: string | null }

--# then date_part() with a computed field is nullable
SELECT date_part(lower('HOUR'), t.at) AS part FROM (VALUES (now()), ('infinity')) AS t (at)
--> { part: number | null }

--# then text functions, to_char() of numeric and extract() of time are non-null
SELECT lower(first_name) AS lowered, upper(last_name) AS raised, to_char(salary, '999D99') AS salary_text, extract(hour FROM starts_at) AS start_hour, date_part('minute', starts_at) AS start_minute FROM member
--> { lowered: string; raised: string; salary_text: string; start_hour: string; start_minute: number }

--# then operators over non-null operands are non-null
SELECT id + 1 AS next_id, first_name || ' ' || last_name AS full_name, salary * 2 AS double_salary, -id AS negated, id % 3 AS bucket, joined_on + 1 AS next_day, tags || 'x'::text AS more_tags, first_name = last_name AS same FROM member
--> { next_id: number; full_name: string; double_salary: string; negated: number; bucket: number; next_day: Date; more_tags: string[]; same: boolean }

--# then only an array cast of a nullable column has nullable elements
SELECT tags::varchar[] AS varchar_tags, ARRAY[id]::bigint[] AS ids, '{1,2}'::integer[] AS literal, ARRAY[nickname]::varchar[] AS maybe_nicknames FROM member
--> { varchar_tags: string[]; ids: string[]; literal: number[]; maybe_nicknames: (string | null)[] }

--# then a non-null timestamptz compared with now() is non-null
SELECT expires_at < now() AS expired FROM member
--> { expired: boolean }
