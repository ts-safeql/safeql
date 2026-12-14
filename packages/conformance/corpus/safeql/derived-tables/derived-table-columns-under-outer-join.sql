--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  motto text
);

CREATE TABLE member (
  first_name text NOT NULL,
  nickname text,
  team_id integer REFERENCES team (id)
);

--# when a derived table meets a join
--# then a LEFT JOIN inside an aliased derived table gives nullable b and c
SELECT d.a, d.b, d.c FROM (SELECT m.first_name, m.nickname, t.name FROM member m LEFT JOIN team t ON t.id = m.team_id) AS d (a, b, c)
--> { a: string; b: string | null; c: string | null }

--# then a star over a left joined derived table makes the aliased columns nullable
SELECT * FROM team t LEFT JOIN (SELECT team_id, first_name, nickname FROM member) AS d (team, member_name, member_nickname) ON d.team = t.id
--> { id: number; name: string; motto: string | null; team: number | null; member_name: string | null; member_nickname: string | null }
