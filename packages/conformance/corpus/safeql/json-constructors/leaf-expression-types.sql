--# setup

CREATE SCHEMA tools;
CREATE DOMAIN handle AS text;
CREATE TYPE place AS (city text, zip int);
CREATE TABLE member (
  id int PRIMARY KEY,
  name varchar(40) NOT NULL,
  handle handle NOT NULL,
  nickname text,
  credit numeric NOT NULL,
  scores int[] NOT NULL,
  home place NOT NULL,
  active int4range NOT NULL
);
CREATE TABLE item (id int PRIMARY KEY, member_id int NOT NULL, title text NOT NULL);

INSERT INTO member VALUES (1, 'Ada', 'ada', NULL, 2.5, '{1,2}', ROW('Paris', 75001), '[1,5)');
INSERT INTO item VALUES (1, 1, 'lamp');

CREATE FUNCTION tools.rank_of(int) RETURNS int LANGUAGE sql AS 'SELECT 1';
CREATE FUNCTION label(int) RETURNS int LANGUAGE sql AS 'SELECT 1';
CREATE FUNCTION label(text) RETURNS text LANGUAGE sql AS 'SELECT $1';
CREATE FUNCTION same(anyelement) RETURNS anyelement LANGUAGE sql AS 'SELECT $1';
CREATE FUNCTION near(int, int) RETURNS boolean LANGUAGE sql AS 'SELECT true';
CREATE OPERATOR <~> (LEFTARG = int, RIGHTARG = int, FUNCTION = near);

--# when a leaf of a built object is an expression
--# then mixed number types pick the operator and function Postgres runs
SELECT jsonb_build_object(
  'half', m.id / 2.0,
  'square', power(m.id, 2),
  'rest', mod(m.id, 5::bigint)
) AS math
FROM member m
--> { math: { half: number; square: number; rest: number } }

--# then varchar and domain columns pick the text overload
SELECT jsonb_build_object('name', upper(m.name), 'at', '@' || m.handle, 'both', m.name || m.handle) AS labels
FROM member m
--> { labels: { name: string; at: string; both: string } }

--# then a user function or operator gives its return type
SELECT jsonb_build_object(
  'rank', tools.rank_of(m.id),
  'code', label(m.id),
  'label', label(m.name),
  'same', same(m.credit),
  'near', m.id <~> 3
) AS called
FROM member m
--> { called: { rank: number | null; code: number | null; label: string | null; same: number | null; near: boolean | null } }
