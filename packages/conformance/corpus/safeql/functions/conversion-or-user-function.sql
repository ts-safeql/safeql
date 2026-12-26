--# setup
CREATE FUNCTION date(text) RETURNS date
  LANGUAGE sql IMMUTABLE AS $$ SELECT to_date(nullif($1, ''), 'YYYY-MM-DD') $$;

CREATE FUNCTION text(integer, zero text DEFAULT NULL) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$ SELECT CASE $1 WHEN 0 THEN $2 ELSE $1::text END $$;

CREATE TABLE request (
  id integer PRIMARY KEY,
  starts_on text NOT NULL CHECK (starts_on ~ '^(\d{4}-\d\d-\d\d)?$'),
  ends_on varchar(10) NOT NULL CHECK (ends_on ~ '^\d{4}-\d\d-\d\d$'),
  priority integer NOT NULL,
  size bigint NOT NULL
);

INSERT INTO request VALUES (1, '2024-03-01', '2024-03-05', 1, 10), (2, '', '2024-04-05', 0, 20);

--# when a user function named like a type takes the type of the argument
--# then date() of a text column calls the function and is nullable
SELECT date(starts_on) AS starts FROM request
--> { starts: Date | null }

--# then date() of a literal from a subquery calls it too and is nullable
SELECT date(d.starts_on) AS starts FROM (SELECT '' AS starts_on) d
--> { starts: Date | null }

--# then text() of an integer calls the one with a default and is nullable
SELECT text(priority) AS priority FROM request
--> { priority: string | null }

--# when the user function takes another type
--# then date() of a varchar column or a literal is a cast and non-null
SELECT date(ends_on) AS ends, date('2024-01-01') AS first_day FROM request
--> { ends: Date; first_day: Date }

--# then text() of a bigint column is a cast and non-null
SELECT text(size) AS size FROM request
--> { size: string }

--# then pg_catalog.text() of an integer column is a cast and non-null
SELECT pg_catalog.text(priority) AS priority FROM request
--> { priority: string }
