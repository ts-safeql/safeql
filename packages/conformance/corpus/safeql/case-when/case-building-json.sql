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
