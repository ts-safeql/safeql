--# setup
CREATE TABLE member (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE member_team (
    member_id INT NOT NULL REFERENCES member(id)
);

CREATE VIEW visible_member AS SELECT id FROM member

--# when a view is inner joined
--# then the view column is a non-null number
SELECT visible_member.id AS member_id
      FROM member_team
        JOIN visible_member ON visible_member.id = member_team.member_id
--> { member_id: number }

--# then an inner join on a left joined column gives a non-null view id
SELECT visible_member.id AS member_id
      FROM member
        LEFT JOIN member_team ON member_team.member_id = member.id
        JOIN visible_member ON visible_member.id = member_team.member_id
--> { member_id: number }

--# then the inner joined view column is non-null inside a derived table
SELECT subquery.member_id
      FROM (
        SELECT visible_member.id AS member_id
        FROM member_team
          JOIN visible_member ON visible_member.id = member_team.member_id
      ) subquery
--> { member_id: number }

--# then a view inside JOIN LATERAL gives a non-null id
SELECT member_lookup.member_id
      FROM member_team
        JOIN LATERAL (
          SELECT visible_member.id AS member_id
          FROM visible_member
          WHERE visible_member.id = member_team.member_id
          LIMIT 1
        ) member_lookup ON TRUE
--> { member_id: number }
