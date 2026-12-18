--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  nickname text,
  team_id integer REFERENCES team (id)
);

CREATE VIEW member_view AS SELECT id, first_name, nickname FROM member;

--# when a table row is turned into JSON
--# then fields are nullable only where the table columns are nullable
SELECT to_jsonb(m) AS j, json_build_object('m', m) AS o FROM member m
--> { j: { id: number; first_name: string; nickname: string | null; team_id: number | null }; o: { m: { id: number; first_name: string; nickname: string | null; team_id: number | null } } }

--# then a row read through a view types fields like the table
SELECT to_jsonb(v) AS j FROM member_view v
--> { j: { id: number; first_name: string; nickname: string | null } }

--# then a row read through a derived table types fields like the table
SELECT to_jsonb(d) AS j FROM (SELECT id, first_name FROM member) AS d
--> { j: { id: number; first_name: string } }

--# then a row read through a WITH query types fields like the table
WITH w AS (SELECT id, first_name FROM member) SELECT to_jsonb(w) AS j FROM w
--> { j: { id: number; first_name: string } }

--# then a row built with ROW() or a cast makes every field nullable
SELECT to_jsonb(ROW(NULL, m.first_name, m.nickname, m.team_id)::member) AS built, to_jsonb((m.id, NULL, NULL, NULL)::member) AS cast_row FROM member m
--> { built: { id: number | null; first_name: string | null; nickname: string | null; team_id: number | null }; cast_row: { id: number | null; first_name: string | null; nickname: string | null; team_id: number | null } }

--# then a row from the LEFT JOIN side is a nullable object
SELECT t.id, to_jsonb(m) AS j FROM team t LEFT JOIN member m ON m.team_id = t.id
--> { id: number; j: { id: number; first_name: string; nickname: string | null; team_id: number | null } | null }
