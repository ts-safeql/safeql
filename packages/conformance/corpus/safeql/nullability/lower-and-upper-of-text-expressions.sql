--# setup

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  last_name varchar NOT NULL,
  nickname text
);

--# when lower() or upper() takes text that is not a text column
--# then lower() and upper() of a trimmed or lowered column are non-null
SELECT lower(trim(first_name)) AS a, upper(trim(first_name)) AS b, lower(lower(first_name)) AS c FROM member
--> { a: string; b: string; c: string }

--# then lower() and upper() of a varchar column are non-null
SELECT lower(last_name) AS lowered, upper(last_name) AS raised FROM member
--> { lowered: string; raised: string }

--# then lower() of a trimmed nullable column stays nullable
SELECT lower(trim(nickname)) AS lowered FROM member
--> { lowered: string | null }
