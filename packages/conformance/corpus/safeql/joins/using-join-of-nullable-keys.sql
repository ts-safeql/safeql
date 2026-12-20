--# setup
CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  team_id integer
);

CREATE TABLE request (
  team_id integer,
  note text NOT NULL
);

INSERT INTO team VALUES (-1, 'x'), (-2, 'y');
INSERT INTO member VALUES (-1, -1), (-2, NULL), (-3, -2);
INSERT INTO request VALUES (-1, 'a'), (NULL, 'b');

--# when both keys of a USING or NATURAL join are nullable columns
--# then an inner join USING gives a non-null merged key
SELECT team_id FROM member JOIN request USING (team_id)
--> { team_id: number }

--# then an inner join USING gives a non-null key on each side
SELECT member.team_id AS member_team, request.team_id AS request_team
FROM member JOIN request USING (team_id)
--> { member_team: number; request_team: number }

--# then a NATURAL JOIN gives a non-null key on each side
SELECT team_id, member.team_id AS member_team, request.team_id AS request_team
FROM member NATURAL JOIN request
--> { team_id: number; member_team: number; request_team: number }

--# then a LEFT JOIN USING leaves every key nullable
SELECT team_id, member.team_id AS member_team, request.team_id AS request_team
FROM member LEFT JOIN request USING (team_id)
--> { team_id: number | null; member_team: number | null; request_team: number | null }

--# then an inner join USING a left-joined key makes the joined row non-null
SELECT member.id AS member_id, request.note
FROM team LEFT JOIN member ON member.id = team.id JOIN request USING (team_id)
--> { member_id: number; note: string }
