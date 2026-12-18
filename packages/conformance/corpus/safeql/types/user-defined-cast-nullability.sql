--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  founded date NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  nickname text,
  team_id integer,
  active boolean NOT NULL
);

CREATE FUNCTION founded_year_or_null(d date) RETURNS integer
  LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN d > '2000-01-01' THEN extract(year FROM d)::integer END $$;
CREATE CAST (date AS integer) WITH FUNCTION founded_year_or_null(date);

CREATE FUNCTION always_one(b boolean) RETURNS bigint
  LANGUAGE sql IMMUTABLE AS $$ SELECT 1::bigint $$;
CREATE CAST (boolean AS bigint) WITH FUNCTION always_one(boolean);

CREATE FUNCTION text_to_zero(t text) RETURNS integer
  LANGUAGE sql IMMUTABLE AS $$ SELECT 0 $$;
CREATE CAST (text AS integer) WITH FUNCTION text_to_zero(text);

--# when user-defined casts replace or add to the built-in casts
--# then a user cast from date to integer is nullable
SELECT founded::integer AS year, CAST(founded AS integer) AS year_again FROM team
--> { year: number | null; year_again: number | null }

--# then a user cast from boolean to bigint is nullable
SELECT active::bigint AS flag FROM member
--> { flag: string | null }
--~ flag is never null: always_one() returns 1

--# then a left-joined name filtered through a user cast is nullable
SELECT m.id, t.name FROM member m LEFT JOIN team t ON t.id = m.team_id WHERE (t.name = 'x')::bigint = 1
--> { id: number; name: string | null }

--# then a text to integer cast through a user function is nullable
SELECT first_name::integer AS zero, nickname::integer AS also_zero FROM member
--> { zero: number | null; also_zero: number | null }
--~ zero is never null: text_to_zero() returns 0, for a NULL argument too
--~ also_zero is never null: text_to_zero() returns 0, for a NULL argument too
