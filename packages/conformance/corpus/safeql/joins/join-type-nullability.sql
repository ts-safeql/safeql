--# setup
CREATE TABLE member (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE team (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    name TEXT NOT NULL
);

CREATE TABLE member_team (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    member_id INT NOT NULL REFERENCES member(id),
    team_id INT NOT NULL REFERENCES team(id)
);

INSERT INTO member (id) OVERRIDING SYSTEM VALUE VALUES (-1);

--# when tables are joined
--# then the columns of an inner join are non-null
SELECT
            member.id as member_id,
            member_team.id as assoc_id
        FROM member
            JOIN member_team ON member.id = member_team.member_id
--> { member_id: number; assoc_id: number }

--# then an unqualified column of the inner joined table is non-null
SELECT team_id
        FROM member
            JOIN member_team ON member.id = member_team.member_id
--> { team_id: number }

--# then a LEFT JOIN makes the right side nullable
SELECT
            member.id as member_id,
            member_team.id as assoc_id
        FROM member
            LEFT JOIN member_team ON member.id = member_team.member_id
--> { member_id: number; assoc_id: number | null }

--# then a RIGHT JOIN makes the left side nullable
SELECT
            member.id as member_id,
            member_team.id as assoc_id
        FROM member
            RIGHT JOIN member_team ON member.id = member_team.member_id
--> { member_id: number | null; assoc_id: number }
--~ member_id is never null: member_team.member_id is a not-null foreign key to member

--# then a FULL JOIN makes both sides nullable
SELECT
            member.id as member_id,
            member_team.id as assoc_id
        FROM member
            FULL JOIN member_team ON member.id = member_team.member_id
--> { member_id: number | null; assoc_id: number | null }
--~ member_id is never null: member_team.member_id is a not-null foreign key to member

--# then the literal name is a number and the joined tname is nullable
SELECT 1 AS name, t.name AS tname FROM member m LEFT JOIN team t ON t.id = m.id
--> { name: number; tname: string | null }

--# then CROSS JOINed count() subselects are non-null numbers
SELECT t.total, u.cnt
FROM (SELECT count(*)::int AS total FROM member) t
CROSS JOIN (SELECT count(*)::int AS cnt FROM team) u
--> { total: number; cnt: number }
