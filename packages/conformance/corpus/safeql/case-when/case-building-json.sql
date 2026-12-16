--# setup
CREATE DOMAIN email AS TEXT;

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  nickname text,
  team_id integer
);

CREATE TABLE member_email (
  member_id INTEGER NOT NULL REFERENCES member(id),
  email email NOT NULL
);

--# when a CASE arm builds JSON
--# then an ELSE NULL arm makes the object nullable
SELECT CASE WHEN m.nickname IS NULL THEN jsonb_build_object('name', m.first_name) ELSE NULL END AS plain FROM member m
--> { plain: { name: string } | null }

--# then an ELSE '{}' arm makes the object keys optional
SELECT CASE WHEN m.team_id IS NOT NULL THEN json_build_object('team', m.team_id) ELSE '{}'::json END AS team_part FROM member m
--> { team_part: { team?: number } }

--# then a JSON string arm and an object arm give a string or object union
SELECT m.id, CASE WHEN m.nickname IS NULL THEN to_jsonb(m.first_name) ELSE jsonb_build_object('nick', m.nickname) END AS label FROM member m
--> { id: number; label: string | { nick: string } }

--# then an object arm over a joined domain column with ELSE NULL is nullable
SELECT
        CASE WHEN member.id IS NOT NULL
        THEN jsonb_build_object('is_test', member_email.email LIKE '%@example.com')
        ELSE NULL
      END AS col
      FROM member
        JOIN member_email ON member.id = member_email.member_id
--> { col: { is_test: boolean } | null }
--~ col is never null: the inner join keeps member.id not null, so CASE takes the object arm
