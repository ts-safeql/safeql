--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  motto text
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  nickname text,
  team_id integer REFERENCES team (id),
  height real NOT NULL,
  weight double precision,
  balance numeric NOT NULL,
  visits bigint NOT NULL,
  rank smallint NOT NULL
);

CREATE TABLE crew (
  id integer PRIMARY KEY,
  crew text NOT NULL
);

--# when a bare table name is passed to a JSON constructor
--# then a name shared with a column is typed as that column
SELECT to_jsonb(crew) AS j, jsonb_build_object('c', crew) AS o FROM crew
--> { j: string; o: { c: string } }

--# then an alias with no matching column is typed as the whole row
SELECT to_jsonb(c) AS j, jsonb_build_object('c', c) AS o FROM crew c
--> { j: { id: number; crew: string }; o: { c: { id: number; crew: string } } }

--# then the query fails because the bare column name is ambiguous
SELECT to_jsonb(crew) AS j FROM crew AS other, crew
--> !! postgres-error: column reference "crew" is ambiguous

--# when a table star is passed to a JSON constructor
--# then each star comes back as an object of the table columns
SELECT jsonb_build_object('member', m.*) AS by_star, json_build_object('team', t.*) AS team FROM member m JOIN team t ON t.id = m.team_id
--> { by_star: { member: { id: number; first_name: string; nickname: string | null; team_id: number; height: number; weight: number | null; balance: number; visits: number; rank: number } }; team: { team: { id: number; name: string; motto: string | null } } }
