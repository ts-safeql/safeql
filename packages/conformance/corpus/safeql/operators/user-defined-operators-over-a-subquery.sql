--# setup
CREATE DOMAIN code AS text;

CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  code code NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  code code NOT NULL
);

CREATE FUNCTION same_code(p_left code, p_right code) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$ SELECT nullif(p_left::text, '') = p_right::text $$;

CREATE OPERATOR = (FUNCTION = same_code, LEFTARG = code, RIGHTARG = code);

CREATE FUNCTION starts_same(p_left text, p_right text) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$ SELECT nullif(left(p_left, 1), 'A') = left(p_right, 1) $$;

CREATE OPERATOR === (FUNCTION = starts_same, LEFTARG = text, RIGHTARG = text);

INSERT INTO team VALUES (1, 'Core', 'c'), (2, 'Data', 'd');
INSERT INTO member VALUES (1, 'Ada', ''), (2, 'Carl', 'c');

--# when a user-defined operator returns NULL for non-null values
--# then IN over a column that uses its = is nullable
SELECT m.code IN (SELECT t.code FROM team t) AS listed FROM member m
--> { listed: boolean | null }

--# then ANY and ALL with it are nullable
SELECT m.first_name === ANY (SELECT t.name FROM team t) AS alike, m.first_name === ALL (SELECT t.name FROM team t) AS all_alike FROM member m
--> { alike: boolean | null; all_alike: boolean | null }

--# then IN over other columns still uses the built-in = and is non-null
SELECT m.id IN (SELECT t.id FROM team t) AS listed FROM member m
--> { listed: boolean }
