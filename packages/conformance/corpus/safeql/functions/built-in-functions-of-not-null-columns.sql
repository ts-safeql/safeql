--# setup
CREATE TABLE member (
  id int PRIMARY KEY,
  name text NOT NULL,
  nickname text,
  email varchar(200) NOT NULL,
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
  born date NOT NULL,
  joined_at timestamptz NOT NULL,
  left_at timestamptz,
  score numeric NOT NULL,
  last_ip inet NOT NULL
);

INSERT INTO member VALUES
  (1, 'Ann,Lee', NULL, 'ann@example.com', '{"tags": ["a"]}', '1990-05-01', '2024-01-31 10:00Z', NULL, 7.5, '10.0.0.1/8'),
  (2, 'Bo', 'bob', 'bo@example.com', '{"tags": []}', '1985-01-31', '2023-06-01 09:00Z', '2024-02-01 09:00Z', 'NaN', '::1');

--# when a built-in function is given not-null columns
--# then the string functions are non-null
SELECT position('a' IN name) AS at, format('%s', name) AS label, overlay(name PLACING '*' FROM 1 FOR 1) AS masked, starts_with(email, 'ann') AS is_ann, regexp_count(name, '[a-z]') AS letters, normalize(name) AS normalized
FROM member
--> { at: number; label: string; masked: string; is_ann: boolean; letters: number; normalized: string }

--# then the date and interval functions are non-null
SELECT make_interval(days => id) AS days, make_date(2024, id % 12 + 1, 1) AS month, joined_at AT TIME ZONE 'UTC' AS utc, date_bin('15 minutes', joined_at, '2000-01-01') AS slot, justify_days(now() - joined_at) AS since, age(joined_at) AS age, (joined_at, joined_at) OVERLAPS (now(), interval '1 day') AS is_today
FROM member
--> { days: string; month: Date; utc: Date; slot: Date; since: string; age: string; is_today: boolean }

--# then the number functions are non-null
SELECT div(score, 2) AS half, gcd(id, 12) AS shared, width_bucket(id, 0, 10, 5) AS bucket, trim_scale(score) AS score
FROM member
--> { half: string; shared: number; bucket: number; score: string }

--# then the JSON functions are non-null
SELECT jsonb_array_length(jsonb_path_query_array(settings, '$.tags[*]')) AS tags, jsonb_set(settings, '{name}', to_jsonb(name))::text AS settings
FROM member
--> { tags: number; settings: string }

--# then the full-text search functions are non-null
SELECT ts_rank(to_tsvector('english', name), websearch_to_tsquery('english', 'ann')) AS rank, ts_headline('english', name, plainto_tsquery('english', 'ann')) AS headline
FROM member
--> { rank: number; headline: string }

--# then the network functions are non-null
SELECT family(last_ip) AS family, netmask(last_ip) AS netmask, abbrev(last_ip) AS short, set_masklen(last_ip, 8) AS subnet
FROM member
--> { family: number; netmask: string; short: string; subnet: string }

--# then the functions that return rows are non-null
SELECT regexp_split_to_table(name, ',') AS part FROM member
--> { part: string }

--# then string_to_table() is non-null
SELECT string_to_table(name, ',') AS part FROM member
--> { part: string }

--# when a built-in function reads or changes the session
--# then the result is non-null
SELECT set_config('app.member', id::text, true) AS member, current_setting('search_path') AS path, pg_advisory_xact_lock(id) AS locked, pg_notify('members', name) AS notified
FROM member
--> { member: string; path: string; locked: void; notified: void }

--# when a built-in function is given a nullable column
--# then the result is nullable, but format() needs only its first argument
SELECT position('b' IN nickname) AS at, left_at AT TIME ZONE 'UTC' AS utc, format('%s', nickname) AS label, format(nickname) AS from_nickname
FROM member
--> { at: number | null; utc: Date | null; label: string; from_nickname: string | null }

--# when a built-in function can return NULL for non-null values
--# then the result is nullable
SELECT to_number(id::text, '') AS parsed, scale(score) AS scale, regexp_substr(name, '^B') AS initial, jsonb_path_exists(settings, 'strict $.name', silent => true) AS has_name
FROM member
--> { parsed: string | null; scale: number | null; initial: string | null; has_name: boolean | null }

--# when WHERE requires a built-in function of a nullable column to be true
--# then the column is non-null
SELECT nickname FROM member WHERE starts_with(nickname, 'b')
--> { nickname: string }
