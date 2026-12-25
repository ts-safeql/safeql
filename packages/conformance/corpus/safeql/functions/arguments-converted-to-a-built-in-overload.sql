--# setup
CREATE DOMAIN short_name AS varchar(50);

CREATE TABLE item (
  id integer PRIMARY KEY,
  name varchar(50) NOT NULL,
  label short_name NOT NULL,
  note varchar(50),
  n smallint NOT NULL,
  amount real NOT NULL,
  made_on date NOT NULL,
  opens_at time NOT NULL,
  flags bit varying(3) NOT NULL
);

INSERT INTO item VALUES
  (1, 'apple', 'fruit', 'fresh', 7, 1.5, '2026-01-02', '09:00', '101'),
  (2, 'pear', 'fruit', NULL, 8, 2.5, 'infinity', '10:00', '110');

--# when PostgreSQL converts an argument to the type a built-in function takes
--# then substring() by position is non-null
SELECT substring(name FROM 1 FOR 2) AS start, substring(label FROM 2) AS rest, substring(flags FROM 1 FOR 2) AS bits FROM item
--> { start: string; rest: string; bits: string }

--# then to_char() and trunc() of a number are non-null
SELECT to_char(n, '99') AS n_text, trunc(n) AS n_whole, trunc(amount) AS amount_whole FROM item
--> { n_text: string; n_whole: number; amount_whole: number }

--# then age() of two dates is non-null
SELECT age(made_on, made_on) AS age FROM item WHERE made_on < 'infinity'
--> { age: string }

--# then substring() of a nullable column is nullable
SELECT substring(note FROM 1 FOR 2) AS start FROM item
--> { start: string | null }

--# then substring() by pattern is nullable
SELECT substring(name FROM 'ap+') AS found FROM item
--> { found: string | null }

--# then to_char() of a date is nullable, since an infinite date gives NULL
SELECT to_char(made_on, 'YYYY') AS made_year FROM item
--> { made_year: string | null }

--# then to_char() of a time is nullable, since an empty format gives NULL
SELECT to_char(opens_at, '') AS opens FROM item
--> { opens: string | null }

--# when WHERE compares a function of a converted nullable column
--# then the column is non-null
SELECT note FROM item WHERE substring(note FROM 1 FOR 2) = 'fr'
--> { note: string }

--# then a column inside a pattern match is non-null too
SELECT note FROM item WHERE substring(note FROM 'fr.*') = 'fresh'
--> { note: string }
