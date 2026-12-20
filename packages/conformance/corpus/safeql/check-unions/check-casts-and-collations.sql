--# options {"checkUnions":true}

--# setup
CREATE COLLATION ignores_case (provider = icu, locale = 'und-u-ks-level2', deterministic = false);
CREATE DOMAIN level_name AS text COLLATE ignores_case CHECK (VALUE IN ('junior', 'senior'));
CREATE DOMAIN loose_name AS text COLLATE ignores_case;
CREATE DOMAIN rank_name AS loose_name CHECK (VALUE IN ('junior', 'senior'));

CREATE TABLE plan (
  id integer PRIMARY KEY,
  tier text NOT NULL CHECK (tier::varchar(1) = 'a'),
  code text NOT NULL CHECK (code::bpchar = 'a'),
  kind text NOT NULL CHECK (kind = 'abc'::varchar(1)),
  size varchar(5) NOT NULL CHECK (size::text = 'small'::varchar),
  labels text NOT NULL CHECK ((labels::text[])::text = '{a}'),
  region text COLLATE ignores_case NOT NULL CHECK (region IN ('north', 'south')),
  level level_name NOT NULL,
  rank rank_name NOT NULL
);

INSERT INTO plan VALUES (1, 'abc', 'a  ', 'a', 'small', '{ a }', 'NORTH', 'junior', 'SENIOR');

--# when a CHECK compares a column through a cast that cuts or pads it
--# then the column is a string, as longer strings pass the CHECK
SELECT tier, code FROM plan
--> { tier: string; code: string }

--# when a CHECK compares a column with a string that a cast cuts
--# then the column is a string, as the string written is not the one compared
SELECT kind FROM plan
--> { kind: string }

--# when a CHECK compares a column through a cast to an array and back
--# then the column is a string, as the array's text is not the string stored
SELECT labels FROM plan
--> { labels: string }

--# when a CHECK compares a column through casts that keep the whole string
--# then the column is the listed string
SELECT size FROM plan
--> { size: 'small' }

--# when a column with a CHECK list has a collation that ignores case
--# then the column is a string, as other spellings pass the CHECK
SELECT region FROM plan
--> { region: string }

--# when a domain with a CHECK list has a collation that ignores case
--# then the column is the listed strings, as the domain compares them exactly
SELECT level FROM plan
--> { level: 'junior' | 'senior' }

--# when a domain with a CHECK list is built on a domain that ignores case
--# then the column is a string, as other spellings pass the CHECK
SELECT rank FROM plan
--> { rank: string }
