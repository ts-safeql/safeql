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
--# then an inner join inside the derived table gives a string team_name
SELECT d.first_name, d.nickname, d.team_name FROM (SELECT m.first_name, m.nickname, t.name AS team_name FROM member m JOIN team t ON t.id = m.team_id) AS d
--> { first_name: string; nickname: string | null; team_name: string }

--# then a LEFT JOIN inside an aliased derived table gives nullable b and c
SELECT d.a, d.b, d.c FROM (SELECT m.first_name, m.nickname, t.name FROM member m LEFT JOIN team t ON t.id = m.team_id) AS d (a, b, c)
--> { a: string; b: string | null; c: string | null }

--# then a LEFT JOIN around the derived table makes the derived columns nullable
SELECT t.name, d.first_name, d.member_count FROM team t LEFT JOIN (SELECT m.team_id, m.first_name, count(*) OVER (PARTITION BY m.team_id) AS member_count FROM member m) AS d ON d.team_id = t.id
--> { name: string; first_name: string | null; member_count: string | null }

--# then a star over a left joined derived table makes the aliased columns nullable
SELECT * FROM team t LEFT JOIN (SELECT team_id, first_name, nickname FROM member) AS d (team, member_name, member_nickname) ON d.team = t.id
--> { id: number; name: string; motto: string | null; team: number | null; member_name: string | null; member_nickname: string | null }

--# then a table left joined to a derived table gives a nullable first_name
SELECT member.first_name FROM (SELECT 1 AS id) AS d LEFT JOIN member ON member.team_id = d.id
--> { first_name: string | null }

--# when WHERE tests a column of a left joined derived table
--# then a strict test rejects the null-extended rows, so first_name is non-null
SELECT t.name, d.first_name FROM team t LEFT JOIN (SELECT team_id, first_name FROM member) AS d ON d.team_id = t.id WHERE d.team_id > 0
--> { name: string; first_name: string }

--# then a test through coalesce() keeps first_name nullable
SELECT t.name, d.first_name FROM team t LEFT JOIN (SELECT team_id, first_name FROM member) AS d ON d.team_id = t.id WHERE coalesce(d.team_id, 0) >= 0
--> { name: string; first_name: string | null }
