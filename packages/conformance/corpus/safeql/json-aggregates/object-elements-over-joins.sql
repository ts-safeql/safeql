--# setup
CREATE TYPE seniority AS ENUM ('junior', 'mid', 'senior', 'principal');

CREATE TABLE team (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL
);

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  team_id int REFERENCES team (id),
  full_name text NOT NULL,
  title text,
  level seniority NOT NULL DEFAULT 'junior',
  salary numeric(12, 2),
  remote boolean
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  code text NOT NULL
);

CREATE TABLE member_item (
  item_id int NOT NULL REFERENCES item (id),
  member_id int NOT NULL REFERENCES member (id)
);

--# when jsonb_agg() collects objects over joins
--# then objects over an inner join come back as a typed array per group
SELECT d.id, d.name, jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name, 'title', e.title) ORDER BY e.full_name) AS people
FROM team d
JOIN member e ON e.team_id = d.id
GROUP BY d.id
--> { id: number; name: string; people: { id: number; name: string; title: string | null }[] }

--# then leaves from the LEFT JOIN side are nullable
SELECT d.id, jsonb_agg(jsonb_build_object('id', e.id, 'level', e.level)) AS people
FROM team d
LEFT JOIN member e ON e.team_id = d.id
GROUP BY d.id
--> { id: number; people: { id: number | null; level: 'junior' | 'mid' | 'senior' | 'principal' | null }[] }

--# then only the LEFT JOIN leaf among inner joins is nullable
SELECT
  p.code,
  jsonb_agg(jsonb_build_object('member', e.full_name, 'team', d.name)) AS members
FROM item p
JOIN member_item a ON a.item_id = p.id
JOIN member e ON e.id = a.member_id
LEFT JOIN team d ON d.id = e.team_id
GROUP BY p.code
--> { code: string; members: { member: string; team: string | null }[] }

--# then rows of a RIGHT JOIN derived table have a nullable full_name
SELECT jsonb_agg(x) AS rows
FROM (
  SELECT e.full_name, d.name AS team
  FROM member e
  RIGHT JOIN team d ON d.id = e.team_id
) x
--> { rows: { full_name: string | null; team: string }[] | null }

--# then a FILTER makes the grouped json_agg() array nullable
SELECT d.id, json_agg(e.full_name ORDER BY e.salary DESC NULLS LAST) FILTER (WHERE e.remote) AS remote_people
FROM team d
JOIN member e ON e.team_id = d.id
GROUP BY d.id
--> { id: number; remote_people: string[] | null }
