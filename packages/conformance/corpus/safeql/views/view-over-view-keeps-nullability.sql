--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  team_id integer,
  nickname text
);

CREATE VIEW member_name AS
  SELECT m.id, m.first_name, m.nickname, t.name AS team_name
  FROM member m LEFT JOIN team t ON t.id = m.team_id;

CREATE VIEW member_name_upper AS
  SELECT id, upper(first_name) AS first_name, nickname, team_name FROM member_name;

--# when a view selects from another view
--# then nullable columns of the inner view are nullable in the outer view
SELECT id, first_name, nickname, team_name FROM member_name_upper
--> { id: number; first_name: string; nickname: string | null; team_name: string | null }
