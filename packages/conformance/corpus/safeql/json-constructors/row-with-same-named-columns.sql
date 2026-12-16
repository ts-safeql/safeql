--# setup

CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  team_id integer REFERENCES team (id)
);

--# when a derived row has two columns with the same name
--# then to_jsonb() of the row has one key per name
SELECT to_jsonb(d) AS j FROM (SELECT m.id, t.id, t.name FROM member m JOIN team t ON t.id = m.team_id) AS d
--> { j: { id: number; name: string } }
