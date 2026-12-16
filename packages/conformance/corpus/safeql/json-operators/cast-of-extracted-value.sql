--# setup

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  settings jsonb NOT NULL DEFAULT '{}'
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  meta jsonb
);

INSERT INTO member (settings) VALUES ('{"page_size": 10, "beta": true}');
INSERT INTO item (meta) VALUES ('{"score": 1.5, "pinned": true}');

--# when an extracted value is cast
--# then ->> cast to int or boolean is nullable
SELECT (a.settings ->> 'page_size')::int AS page_size, (a.settings ->> 'beta')::boolean AS beta
FROM member a
--> { page_size: number | null; beta: boolean | null }

--# then -> cast to numeric or boolean is nullable
SELECT (p.meta -> 'score')::numeric AS score, (p.meta -> 'pinned')::boolean AS pinned
FROM item p
--> { score: string | null; pinned: boolean | null }

--# then a jsonb null cast to int is an error before pg18 and null on pg18
SELECT (a.settings -> 'missing')::int AS missing, ('null'::jsonb)::int4 AS null_number
FROM member a
--> !! postgres-error: cannot cast jsonb null to type integer
--> [pg18] { missing: number | null; null_number: null }
--~ [pg18] runs
