--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  team_id integer REFERENCES team (id)
);

CREATE TABLE member_assignment (
  member_id integer NOT NULL REFERENCES member (id)
);

CREATE TABLE member_email (
  member_id integer NOT NULL REFERENCES member (id)
);

--# when a joined SELECT returns columns that share a name
--# then the query fails, listing every column whose name repeats
SELECT m.id, t.id, m.first_name AS name, t.name FROM member m JOIN team t ON t.id = m.team_id
--> !! duplicate-columns: Duplicate columns: member.id, team.id, member.first_name (alias: name), team.name

--# then a star over a nested join fails because member_id appears twice
SELECT * FROM member m LEFT JOIN (member_assignment a JOIN member_email e ON e.member_id = a.member_id) ON a.member_id = m.id
--> !! duplicate-columns: Duplicate columns: member_assignment.member_id, member_email.member_id
