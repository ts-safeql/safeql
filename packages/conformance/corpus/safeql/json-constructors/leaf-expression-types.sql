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
--# then a test inside a subquery is a boolean leaf
SELECT (
  SELECT jsonb_agg(jsonb_build_object(
    'titled', i.title IS NOT NULL,
    'mine', i.member_id = m.id AND NOT i.id IN (2, 3),
    'lamp', i.title LIKE 'l%',
    'early', i.id BETWEEN 1 AND 5
  ))
  FROM item i
  WHERE i.member_id = m.id
) AS items
FROM member m
--> { items: { titled: boolean; mine: boolean; lamp: boolean; early: boolean }[] | null }
--~ items is never null: the only member has an item

--# then CASE and greatest() give the type their values share
SELECT jsonb_build_object(
  'note', CASE WHEN m.id > 5 THEN m.nickname IS NULL ELSE m.credit > 1 END,
  'total', sum(CASE WHEN m.id > 5 THEN 1 ELSE 0 END) OVER (),
  'most', greatest(m.id, m.credit)
) AS stats
FROM member m
--> { stats: { note: boolean; total: number; most: number } }

--# then a leaf of a UNION arm or an array subquery keeps its type
SELECT jsonb_build_object('known', m.nickname IS NOT NULL) AS info FROM member m
UNION ALL
SELECT jsonb_build_object('known', i.title IS NOT NULL) FROM item i
--> { info: { known: boolean } }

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

--# then an array element, a composite field and a range bound keep their types
SELECT jsonb_build_object(
  'score', m.scores[1],
  'city', (m.home).city,
  'zip', (m.home).zip,
  'since', lower(m.active)
) AS parts
FROM member m
--> { parts: { score: number | null; city: string | null; zip: number | null; since: number | null } }

--# then a RETURNING leaf keeps its type
UPDATE member SET nickname = 'ace' RETURNING jsonb_build_object('named', nickname IS NOT NULL, 'next', id + 1) AS saved
--> { saved: { named: boolean; next: number } }
