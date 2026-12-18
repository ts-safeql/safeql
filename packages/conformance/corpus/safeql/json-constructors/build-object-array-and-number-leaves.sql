--# setup

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  nickname text,
  height real NOT NULL,
  weight double precision,
  balance numeric NOT NULL,
  visits bigint NOT NULL,
  rank smallint NOT NULL
);

--# when arrays and numbers are leaves of a built object
--# then a NULL or nullable array element makes the elements nullable
SELECT jsonb_build_object('names', ARRAY[m.first_name, NULL]) AS a, jsonb_build_object('nicks', ARRAY[m.nickname]) AS b, json_build_array(ARRAY[1, NULL, 3]) AS c FROM member m
--> { a: { names: (string | null)[] }; b: { nicks: (string | null)[] }; c: (number | null)[][] }

--# then real, double, numeric, bigint and smallint leaves come back as numbers
SELECT jsonb_build_object('height', m.height, 'weight', m.weight, 'balance', m.balance, 'visits', m.visits, 'rank', m.rank) AS j FROM member m
--> { j: { height: number; weight: number | null; balance: number; visits: number; rank: number } }
